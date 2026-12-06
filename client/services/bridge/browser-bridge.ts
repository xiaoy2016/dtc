/**
 * 浏览器桥（B1）—— DTC 主进程 ↔ 用户本地 Chrome 扩展（MV3）的唯一指令通道
 *
 * 设计（docs/工作流/05-扩展采集引擎MVP.md §四.1）：
 *   - WebSocketServer(ws) 绑 127.0.0.1:8765（ZHIKE_BRIDGE_PORT 可覆盖，测试用随机端口），path /ws
 *   - 首条消息必须 {type:'auth', token}：timingSafeEqual 恒时比对（sha256 归一化长度，防时序攻击）；
 *     鉴权通过 → 成为当前 chrome socket（新连接顶替旧连接），失败立即 close
 *   - token：ensureBridgeToken() 首次生成 32 字节 hex，存 ops.db bridge_state（迁移 v13，fail-closed）
 *   - browserCommand(action, params?, timeoutMs?)：request_id 请求/响应 + pending map + 超时清理
 *
 * 信任模型：桥与扩展同机（127.0.0.1 + token），采集只读 DOM，不提交表单。
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { getDb } from '../db/connection';
import { registerMigration } from '../db/migrations';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

/* ------------------------------------------------------------------ */
/* v13 迁移：bridge_state（token 等桥状态；沿用 comment-rpa/db.ts 建表模式） */
/* ------------------------------------------------------------------ */

registerMigration({
  version: 13,
  name: 'bridge-state-table',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS bridge_state (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `);
  },
});

/* ------------------------------------------------------------------ */
/* token 管理                                                          */
/* ------------------------------------------------------------------ */

const TOKEN_KEY = 'bridge_token';

/** 首次调用生成 32 字节 hex token 并落库；已有则复用（幂等，进程重启不换 token） */
export function ensureBridgeToken(): string {
  const d: Db = getDb();
  const row = d.prepare('SELECT value FROM bridge_state WHERE key = ?').get(TOKEN_KEY) as
    | { value: string | null }
    | undefined;
  if (row?.value) return row.value;
  const token = randomBytes(32).toString('hex');
  // ON CONFLICT 兜底并发：撞车时以先落库者为准，重读保证返回值与库内一致
  d.prepare(
    `INSERT INTO bridge_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`
  ).run(TOKEN_KEY, token);
  const settled = d.prepare('SELECT value FROM bridge_state WHERE key = ?').get(TOKEN_KEY) as
    | { value: string | null }
    | undefined;
  return settled?.value ?? token;
}

/** 恒时比对：sha256 归一化长度后 timingSafeEqual（不等长 token 不暴露长度差） */
function tokenMatches(input: string, expected: string): boolean {
  const a = createHash('sha256').update(input, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/* ------------------------------------------------------------------ */
/* 桥状态                                                              */
/* ------------------------------------------------------------------ */

let wss: WebSocketServer | null = null;
let chromeSocket: WebSocket | null = null;
let bridgePort = 8765;

/** 扩展未连接的可读错误（MCP/引擎/工作流统一引用，指导用户完成安装配对） */
export const BRIDGE_NOT_CONNECTED_MSG =
  'Chrome 扩展未连接——请在 Chrome 安装并启用智客采集扩展（chrome-extension/ 目录，开发者模式加载），并在扩展弹窗填入连接令牌';

/** 桥连接态（zhike_ext_status 工具契约） */
export interface BridgeStatus {
  listening: boolean;
  port: number;
  connected: boolean;
  /** token 前 6 位 + …（诊断比对用，不回传完整 token） */
  tokenHint: string;
}

export function bridgeStatus(): BridgeStatus {
  const connected = chromeSocket !== null && chromeSocket.readyState === WebSocket.OPEN;
  const tokenHint = `${ensureBridgeToken().slice(0, 6)}…`;
  return { listening: wss !== null, port: bridgePort, connected, tokenHint };
}

/* ------------------------------------------------------------------ */
/* 命令往返（request_id + pending map）                                 */
/* ------------------------------------------------------------------ */

interface PendingEntry {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingEntry>();

function rejectAllPending(reason: string): void {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
    pending.delete(id);
  }
}

/** 处理扩展响应消息：{request_id, ok, data?, error?}（非响应消息静默忽略） */
function handleExtensionMessage(raw: unknown): void {
  let msg: { request_id?: string; ok?: boolean; data?: unknown; error?: string };
  try {
    msg = JSON.parse(String(raw));
  } catch {
    return; // 坏 JSON 忽略（token 嗅探等非扩展流量已在鉴权层拦截）
  }
  const id = msg?.request_id;
  if (typeof id !== 'string' || !pending.has(id)) return;
  const p = pending.get(id)!;
  pending.delete(id);
  clearTimeout(p.timer);
  if (msg.ok) p.resolve(msg.data);
  else p.reject(new Error(msg.error || '扩展指令执行失败'));
}

/**
 * 向 Chrome 扩展发一条指令并等待响应。
 * 未连接抛 BRIDGE_NOT_CONNECTED_MSG；超时（默认 30s）reject 并清理 pending。
 */
export function browserCommand(
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs = 30_000,
): Promise<unknown> {
  if (!chromeSocket || chromeSocket.readyState !== WebSocket.OPEN) {
    throw new Error(BRIDGE_NOT_CONNECTED_MSG);
  }
  const requestId = randomUUID();
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`浏览器指令超时：${action}（${timeoutMs}ms 内无响应）`));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer });
    try {
      chromeSocket!.send(JSON.stringify({ request_id: requestId, action, ...params }));
    } catch (err) {
      pending.delete(requestId);
      clearTimeout(timer);
      reject(new Error(`浏览器指令发送失败：${err instanceof Error ? err.message : String(err)}`));
    }
  });
}

/* ------------------------------------------------------------------ */
/* 启停                                                                */
/* ------------------------------------------------------------------ */

/**
 * 启动桥（幂等：已启动直接返回端口）。鉴权成功的连接顶替旧连接成为当前 chrome socket。
 * 返回实际监听端口（生产 8765；ZHIKE_BRIDGE_PORT 覆盖；port 0 = 系统随机分配，测试用）。
 */
export async function startBridge(opts?: { port?: number }): Promise<number> {
  if (wss) return bridgePort;
  bridgePort =
    opts?.port ??
    (Number(process.env.ZHIKE_BRIDGE_PORT) || 8765);
  const token = ensureBridgeToken();

  const server = new WebSocketServer({ host: '127.0.0.1', port: bridgePort, path: '/ws' });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    // 端口占用等启动错误给可读错误（含端口与换端口指引），不裸抛 EADDRINUSE
    server.once('error', (err) =>
      reject(new Error(`浏览器桥监听失败（端口 ${bridgePort} 被占用？可设 ZHIKE_BRIDGE_PORT 换端口）：${err instanceof Error ? err.message : String(err)}`)));
  });
  // port 0：以内核实际分配为准（测试防端口冲突）
  const addr = server.address();
  if (typeof addr === 'object' && addr !== null) bridgePort = addr.port;

  server.on('connection', (ws) => {
    // 首条消息必须鉴权：失败/坏格式立即 close
    ws.once('message', (data) => {
      let authed = false;
      try {
        const msg = JSON.parse(String(data)) as { type?: string; token?: string };
        if (msg?.type === 'auth' && typeof msg.token === 'string' && tokenMatches(msg.token, token)) {
          authed = true;
        }
      } catch {
        authed = false;
      }
      if (!authed) {
        ws.close();
        return;
      }
      // 新连接顶替旧连接（扩展重载/重开浏览器场景）
      if (chromeSocket && chromeSocket !== ws) {
        // 旧 socket 在途命令永远等不到响应：先拒绝再顶替（否则挂满超时时长才收口）
        rejectAllPending('Chrome 扩展连接已被新连接顶替');
        try { chromeSocket.close(); } catch { /* 旧连接已在关闭中 */ }
      }
      chromeSocket = ws;
      try { ws.send(JSON.stringify({ type: 'auth_ok' })); } catch { /* 发送失败等 close 事件收口 */ }
      ws.on('message', (d2) => handleExtensionMessage(d2));
      ws.on('close', () => {
        if (chromeSocket === ws) {
          chromeSocket = null;
          rejectAllPending('Chrome 扩展连接已断开');
        }
      });
      ws.on('error', () => { try { ws.close(); } catch { /* 已销毁 */ } });
    });
  });

  wss = server;
  return bridgePort;
}

/** 停止桥：断开扩展连接、拒绝在途命令、关闭 server（幂等） */
export function stopBridge(): void {
  rejectAllPending('浏览器桥已停止');
  if (chromeSocket) {
    try { chromeSocket.close(); } catch { /* 已关闭 */ }
    chromeSocket = null;
  }
  if (wss) {
    try { wss.close(); } catch { /* 已关闭 */ }
    wss = null;
  }
}
