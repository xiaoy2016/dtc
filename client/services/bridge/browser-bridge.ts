/**
 * 浏览器桥（B1）—— DTC 主进程 ↔ 专用 Chrome 实例内采集扩展（MV3）的唯一指令通道
 *
 * v2 信任模型（令牌已取消）：
 *   - WebSocketServer(ws) 只绑 127.0.0.1:8765（ZHIKE_BRIDGE_PORT 可覆盖，测试用随机端口），path /ws
 *   - 连接即信任：专用 Chrome 实例由客户端自己拉起（独立 user-data-dir + --load-extension），
 *     能连上回环端口的只有本机进程；本机恶意进程本可直读 ops.db，令牌不构成额外防线。
 *     扩展 TCP 连接成功即成为当前 chrome socket（新连接顶替旧连接），桥回 {type:'bridge_ready'}。
 *   - 采集实例与用户日常 Chrome 完全隔离：专用 profile，用户在跑 Chrome 也互不干扰。
 *
 * 指令往返：browserCommand(action, params?) → {request_id, action, ...params} → {request_id, ok, data?|error?}
 * 信任边界：桥与扩展同机（127.0.0.1 回环），采集只读 DOM，翻页点击过白名单守卫（D17）。
 */
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { userDataDir } from '../sqlite/connection';
import { logEvent } from '../log/logger';

/* ------------------------------------------------------------------ */
/* 桥状态                                                              */
/* ------------------------------------------------------------------ */

let wss: WebSocketServer | null = null;
let chromeSocket: WebSocket | null = null;
let bridgePort = 8765;

/** 扩展未连接的可读错误（MCP/引擎/工作流统一引用） */
export const BRIDGE_NOT_CONNECTED_MSG =
  'Chrome 扩展未连接——客户端会自动拉起专用采集 Chrome 实例并加载扩展（无需任何手动配置）；若持续失败请检查 Chrome 是否已安装';

/** 桥连接态（zhike_ext_status 工具契约） */
export interface BridgeStatus {
  listening: boolean;
  port: number;
  connected: boolean;
}

export function bridgeStatus(): BridgeStatus {
  const connected = chromeSocket !== null && chromeSocket.readyState === WebSocket.OPEN;
  return { listening: wss !== null, port: bridgePort, connected };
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
    return; // 坏 JSON 忽略
  }
  const id = msg?.request_id;
  if (typeof id !== 'string') return;
  const p = pending.get(id);
  if (!p) {
    // 扩展主动消息（不在 pending）：P15 心跳 ping → 回 pong（扩展据此探活半开连接）
    const m = msg as { request_id?: string; action?: string };
    if (m.action === 'ping') {
      try { chromeSocket?.send(JSON.stringify({ request_id: id, ok: true, data: { pong: true, ts: Date.now() } })); } catch { /* 断开由 close 收口 */ }
    }
    return;
  }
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
 * 启动桥（幂等：已启动直接返回端口）。任何本机回环连接即被接受为当前 chrome socket
 * （新连接顶替旧连接）。返回实际监听端口（生产 8765；ZHIKE_BRIDGE_PORT 覆盖；port 0 = 随机，测试用）。
 */
export async function startBridge(opts?: { port?: number }): Promise<number> {
  if (wss) return bridgePort;
  bridgePort =
    opts?.port ??
    (Number(process.env.ZHIKE_BRIDGE_PORT) || 8765);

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
    // 消息监听必须先于分类挂上：探针响应在收编前到达，晚挂会把它丢掉导致分类永远超时
    ws.on('message', (d2) => handleExtensionMessage(d2));
    ws.on('error', () => { try { ws.close(); } catch { /* 已销毁 */ } });
    // 连接即信任（只绑回环），但要先分类：旧版扩展（如用户日常 Chrome 里装过的老副本）
    // 也会连 8765 并抢走 socket——实跑取证：旧 SW 跑动态 import() 直接报错。
    // 探针 get_version：答得上来的（新版）才收编，答不上来立即 close（其自身退避重连，无风暴副作用）。
    classifyIncoming(ws);
  });

  wss = server;
  return bridgePort;
}

/** 新连接分类：探针 get_version 通过（ok:true）→ 收编为当前 socket；失败/超时 → close */
function classifyIncoming(ws: WebSocket): void {
  const requestId = randomUUID();
  let settled = false;
  const timer = setTimeout(() => finish(false), 2000);
  const finish = (ok: boolean, version: string | null = null): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    pending.delete(requestId);
    if (!ok) {
      try { ws.close(); } catch { /* 已关闭 */ }
      return;
    }
    adoptConnection(ws, version);
  };
  pending.set(requestId, {
    resolve: (data) => {
      const version = (data as { version?: unknown } | null)?.version;
      finish(typeof version === 'string', typeof version === 'string' ? version : null);
    },
    reject: () => finish(false),
    timer,
  });
  try {
    ws.send(JSON.stringify({ request_id: requestId, action: 'get_version' }));
  } catch {
    finish(false);
  }
}

/** 收编连接：新连接顶替旧连接（扩展重载/专用实例重启场景） */
function adoptConnection(ws: WebSocket, version: string | null): void {
  if (chromeSocket && chromeSocket !== ws) {
    // 旧 socket 在途命令永远等不到响应：先拒绝再顶替（否则挂满超时时长才收口）
    rejectAllPending('Chrome 扩展连接已被新连接顶替');
    try { chromeSocket.close(); } catch { /* 旧连接已在关闭中 */ }
  }
  chromeSocket = ws;
  logEvent('INFO', 'BRIDGE', 'extensionAdopted', { version: version ?? 'unknown' });
  try { ws.send(JSON.stringify({ type: 'bridge_ready' })); } catch { /* 发送失败等 close 事件收口 */ }
  ws.on('close', () => {
    if (chromeSocket === ws) {
      chromeSocket = null;
      rejectAllPending('Chrome 扩展连接已断开');
    }
  });
}

/** 停止桥：断开扩展连接、拒绝在途命令、关闭 server（幂等；不杀专用 Chrome 实例） */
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

/* ------------------------------------------------------------------ */
/* 专用采集 Chrome 实例（与用户日常 Chrome 隔离）                        */
/* ------------------------------------------------------------------ */

/** 专用 profile 目录标记（进程检测 + 隔离的关键字串） */
const PROFILE_MARKER = 'zhike-collect-profile';

/** 专用 profile 目录：<userData>/chrome-collect-profile（ZHIKE_COLLECT_PROFILE_DIR 覆盖，测试用） */
function collectProfileDir(): string {
  if (process.env.ZHIKE_COLLECT_PROFILE_DIR) return process.env.ZHIKE_COLLECT_PROFILE_DIR;
  try {
    return path.join(userDataDir(), PROFILE_MARKER);
  } catch {
    // 非主进程/无 env（不应发生）：退回临时目录，保持拉起链路可用
    return path.join('/tmp', PROFILE_MARKER);
  }
}

/** 扩展目录：开发态 = 项目 chrome-extension/；打包后用 ZHIKE_EXT_DIR 指向 asarUnpacked 目录 */
function extensionDir(): string {
  if (process.env.ZHIKE_EXT_DIR) return process.env.ZHIKE_EXT_DIR;
  return path.resolve(process.cwd(), 'chrome-extension');
}

/** Chrome 可执行文件：ZHIKE_CHROME_BIN 覆盖 > Chrome for Testing（userData/chrome-cft，官方唯一允许 --load-extension 的构建）> 平台默认 */
function chromeBinary(): string {
  if (process.env.ZHIKE_CHROME_BIN) return process.env.ZHIKE_CHROME_BIN;
  try {
    // Google Chrome 137+ 稳定版已忽略 --load-extension（实跑取证：extension_service.cc "--load-extension is not allowed"），
    // 自动加载扩展必须用 Chrome for Testing（chrome-cft 缓存目录，scripts 侧负责下载解压）
    const cft = path.join(
      userDataDir(), 'chrome-cft', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing',
    );
    if (fs.existsSync(cft)) return cft;
  } catch { /* userDataDir 不可用时退回平台默认 */ }
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (process.platform === 'win32') return 'chrome';
  return 'google-chrome';
}

/** 检测专用采集实例是否已在运行（pgrep 匹配 profile 标记；失败视为未运行，不阻塞主流程） */
function dedicatedChromeRunning(): boolean {
  try {
    if (process.platform === 'win32') {
      // wmic 在 Windows 11 24H2 已被系统移除（检测失效会导致每次重复拉起专用实例）——
      // 优先 PowerShell Get-CimInstance，失败（旧版 Windows/执行策略限制）回退 wmic，再失败视为未运行
      try {
        const out = execFileSync(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-Command',
           "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Select-Object -ExpandProperty CommandLine"],
          { encoding: 'utf8', timeout: 8000 },
        );
        return out.includes(PROFILE_MARKER);
      } catch { /* 回退 wmic（Win10 及旧版） */ }
      try {
        const out = execFileSync('wmic', ['process', 'where', "name='chrome.exe'", 'get', 'commandline'], { encoding: 'utf8', timeout: 8000 });
        return out.includes(PROFILE_MARKER);
      } catch { /* wmic 也不可用：视为未运行 */ }
      return false;
    }
    const out = execFileSync('pgrep', ['-f', PROFILE_MARKER], { encoding: 'utf8' });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * 拉起专用 Chrome 实例（独立 user-data-dir + --load-extension，扩展随实例自动加载）：
 *   - 用户日常 Chrome 在不在跑都无所谓——独立 profile 必起新实例，互不干扰
 *   - --no-first-run / --no-default-browser-check：全新 profile 不弹首跑向导
 *   - 尽力而为：拉起失败返回 false 不阻塞（扩展也可能被手动装进其他 Chromium 浏览器）
 */
function launchDedicatedChrome(): boolean {
  try {
    const extDir = extensionDir();
    const profileDir = collectProfileDir();
    if (!fs.existsSync(extDir)) {
      logEvent('WARN', 'BRIDGE', 'dedicatedLaunchSkip', { reason: 'extension dir not found', extDir });
      return false;
    }
    fs.mkdirSync(profileDir, { recursive: true });
    const bin = chromeBinary();
    const args = [
      `--user-data-dir=${profileDir}`,
      `--load-extension=${extDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      // 专用采集实例不做视觉渲染：CfT 在部分 macOS 上 GPU 进程反复崩溃导致 FATAL 退出
      //（实跑取证：gpu_data_manager_impl_private.cc "GPU process isn't usable. Goodbye."）
      '--disable-gpu',
      // CfT helper 子进程（GPU/网络）从终端上下文拉起时 seatbelt 初始化失败 SIGABRT（exit_code=6）——
      // 实测 --no-sandbox 后稳定存活。专用实例只做只读采集任务，信任边界在客户端进程与白名单守卫（D17）。
      '--no-sandbox',
      'about:blank',
    ];
    const p = spawn(bin, args, { detached: true, stdio: 'ignore' });
    p.unref?.();
    logEvent('INFO', 'BRIDGE', 'dedicatedChromeLaunched', { profileDir, extDir });
    return true;
  } catch (err) {
    logEvent('WARN', 'BRIDGE', 'dedicatedLaunchFail', { err: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export interface EnsureExtensionResult {
  connected: boolean;
  /** 调用时专用采集实例是否已在运行 */
  browserWasRunning: boolean;
  /** 是否由本次调用拉起了专用实例 */
  launched: boolean;
  waitedMs: number;
}

/**
 * 主动确保扩展在线（插件是执行器：客户端拉起专用实例、下发任务，插件只管执行）。
 * 已连接立即返回；否则检测专用实例（未运行则拉起），轮询等待扩展回连，直到超时。
 * 不抛异常（拉起失败/超时都返回 connected:false，由调用方决定是否让任务自然失败）。
 * probe/isBrowserRunning/launch 可注入（测试免真浏览器）。
 */
export async function ensureExtensionConnected(
  opts: {
    timeoutMs?: number;
    launchBrowser?: boolean;
    probe?: () => boolean;
    isBrowserRunning?: () => boolean;
    launch?: () => boolean;
  } = {},
): Promise<EnsureExtensionResult> {
  const timeoutMs = opts.timeoutMs ?? 25_000;
  const probe = opts.probe ?? (() => bridgeStatus().connected);
  const isBrowserRunning = opts.isBrowserRunning ?? dedicatedChromeRunning;
  const launch = opts.launch ?? launchDedicatedChrome;
  const startedAt = Date.now();
  if (probe()) return { connected: true, browserWasRunning: true, launched: false, waitedMs: 0 };
  const browserWasRunning = isBrowserRunning();
  let launched = false;
  if (opts.launchBrowser !== false && !browserWasRunning) {
    launched = launch();
    if (launched) logEvent('INFO', 'BRIDGE', 'browserLaunched', { dedicated: true });
  }
  while (Date.now() - startedAt < timeoutMs) {
    if (probe()) {
      const waitedMs = Date.now() - startedAt;
      logEvent('INFO', 'BRIDGE', 'extensionEnsured', { launched, waitedMs });
      return { connected: true, browserWasRunning, launched, waitedMs };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  logEvent('WARN', 'BRIDGE', 'extensionEnsureTimeout', { launched, timeoutMs });
  return { connected: false, browserWasRunning, launched, waitedMs: Date.now() - startedAt };
}
