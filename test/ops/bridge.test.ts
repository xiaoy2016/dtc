/**
 * 浏览器桥集成测试（B1）—— 真实 ws 客户端连真 server（端口 0 = 内核随机分配）
 *
 * 被测：client/services/bridge/browser-bridge.ts（startBridge/ensureBridgeToken/browserCommand）。
 * 锁契约：
 *   - 首条消息必须 {type:'auth', token}：错 token / 坏 JSON / 非 auth 消息 → 立即 close
 *   - 对 token → auth_ok + 成为当前 chrome socket；新连接顶替旧连接
 *   - browserCommand 请求/响应往返（request_id）；ok=false reject；超时 reject 并清理
 *   - 连接断开 → 在途命令立即 reject；未连接 → 可读错误
 *   - token：32 字节 hex，持久化 bridge_state（重启不换）
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { getDb } from '../../client/services/db/connection';
import {
  BRIDGE_NOT_CONNECTED_MSG,
  browserCommand,
  bridgeStatus,
  ensureBridgeToken,
  startBridge,
  stopBridge,
} from '../../client/services/bridge/browser-bridge';

/* ------------------------------ 模拟扩展客户端（真实 ws 连接） ------------------------------ */

type Msg = Record<string, unknown>;

class FakeExtension {
  ws: WebSocket;
  private queue: Msg[] = [];
  private waiters: Array<{ resolve: (m: Msg) => void; timer: ReturnType<typeof setTimeout> }> = [];
  readonly opened: Promise<void>;
  readonly closed: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.closed = new Promise((resolve) => this.ws.once('close', resolve));
    this.ws.on('message', (data) => {
      let msg: Msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      const w = this.waiters.shift();
      if (w) { clearTimeout(w.timer); w.resolve(msg); }
      else this.queue.push(msg);
    });
  }

  send(msg: unknown): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  /** 读取下一条消息（队列优先，超时抛错防悬挂） */
  next(timeoutMs = 2000): Promise<Msg> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex((w) => w.timer === timer);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error('等待扩展消息超时'));
      }, timeoutMs);
      this.waiters.push({ resolve, timer });
    });
  }

  /** 以扩展身份应答一条指令：{request_id, ok, data} */
  async answer(transform: (cmd: Msg) => Msg | Promise<Msg>, timeoutMs = 2000): Promise<Msg> {
    const cmd = await this.next(timeoutMs);
    const res = await transform(cmd);
    this.send(res);
    return cmd;
  }

  close(): void {
    try { this.ws.close(); } catch { /* 已关闭 */ }
  }
}

/** 建立已鉴权连接（authPayload 传非对象可测坏格式） */
async function connectExt(token: unknown, raw?: string): Promise<FakeExtension> {
  const ext = new FakeExtension(`ws://127.0.0.1:${port}/ws`);
  await ext.opened;
  ext.send(raw ?? { type: 'auth', token });
  return ext;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 轮询等待条件（时序确定性） */
async function until(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('until 条件超时');
    await sleep(10);
  }
}

/* ------------------------------ 用例 ------------------------------ */

let port = 0;

beforeAll(async () => {
  port = await startBridge({ port: 0 }); // 随机端口：测试间并行不冲突
});

afterAll(() => {
  stopBridge();
});

describe('token 管理（bridge_state 持久化）', () => {
  it('ensureBridgeToken：32 字节 hex，幂等复用，落库可读回', () => {
    const t1 = ensureBridgeToken();
    const t2 = ensureBridgeToken();
    expect(t1).toBe(t2);
    expect(t1).toMatch(/^[0-9a-f]{64}$/);
    const row = getDb().prepare(`SELECT value FROM bridge_state WHERE key = 'bridge_token'`).get() as { value: string };
    expect(row.value).toBe(t1);
  });

  it('bridgeStatus：listening + 随机端口 + tokenHint（不回传完整 token）', () => {
    const s = bridgeStatus();
    expect(s.listening).toBe(true);
    expect(s.port).toBe(port);
    expect(s.connected).toBe(false);
    expect(s.tokenHint).toMatch(/^[0-9a-f]{6}…$/);
  });

  it('未连接时 browserCommand 抛可读错误（含安装指引；同步抛出）', async () => {
    expect(() => browserCommand('ping')).toThrow('Chrome 扩展未连接');
    expect(() => browserCommand('ping')).toThrow(BRIDGE_NOT_CONNECTED_MSG);
  });
});

describe('鉴权（首条消息契约）', () => {
  it('错 token：立即 close（不回 auth_ok）', async () => {
    const ext = await connectExt('f'.repeat(64));
    await ext.closed;
    expect(bridgeStatus().connected).toBe(false);
  });

  it('坏 JSON / 非 auth 首条消息：立即 close', async () => {
    const badJson = await connectExt(undefined, 'not-json{{{');
    await badJson.closed;
    const wrongType = await connectExt(undefined, JSON.stringify({ type: 'hello', token: ensureBridgeToken() }));
    await wrongType.closed;
    expect(bridgeStatus().connected).toBe(false);
  });

  it('对 token：auth_ok + 成为当前 chrome socket', async () => {
    const ext = await connectExt(ensureBridgeToken());
    const res = await ext.next();
    expect(res).toEqual({ type: 'auth_ok' });
    expect(bridgeStatus().connected).toBe(true);
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('新连接顶替旧连接（扩展重载场景）', async () => {
    const first = await connectExt(ensureBridgeToken());
    await first.next(); // auth_ok
    const second = await connectExt(ensureBridgeToken());
    await second.next(); // auth_ok
    await first.closed; // 旧连接被顶替关闭
    expect(bridgeStatus().connected).toBe(true);
    second.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('新连接顶替旧连接：旧 socket 在途命令立即 reject（不等超时）', async () => {
    const first = await connectExt(ensureBridgeToken());
    await first.next(); // auth_ok
    const p = browserCommand('will_be_replaced'); // 经旧 socket 发出，尚无响应
    const assertion = expect(p).rejects.toThrow('顶替'); // 先挂 handler，防替换触发时 reject 无人接
    const second = await connectExt(ensureBridgeToken());
    await second.next(); // auth_ok（触发顶替）
    await assertion;
    await first.closed;
    second.close();
    await until(() => bridgeStatus().connected === false);
  });
});

describe('命令往返（request_id + pending map）', () => {
  it('ping 往返：请求带 request_id/action，响应 data 原样回传', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    const pendingPromise = browserCommand('ping');
    const cmd = await ext.answer((m) => ({ request_id: m.request_id as string, ok: true, data: { pong: true } }));
    expect(cmd.action).toBe('ping');
    expect(typeof cmd.request_id).toBe('string');
    await expect(pendingPromise).resolves.toEqual({ pong: true });
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('params 顶层展开（open_url 形如 {request_id, action, url}）', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    const p = browserCommand('open_url', { url: 'https://example.com' });
    const cmd = await ext.answer((m) => ({ request_id: m.request_id as string, ok: true, data: { tabId: 7 } }));
    expect(cmd.url).toBe('https://example.com');
    await expect(p).resolves.toEqual({ tabId: 7 });
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('ok=false → reject error 文本', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    const p = browserCommand('extract_page');
    await ext.answer((m) => ({ request_id: m.request_id as string, ok: false, error: '选择器失效' }));
    await expect(p).rejects.toThrow('选择器失效');
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('超时：无响应 → reject 并清理 pending（后续断开不再二次 reject 报错）', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    await expect(browserCommand('slow_action', {}, 120)).rejects.toThrow('超时');
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });

  it('连接断开 → 在途命令立即 reject（不等超时）', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    const p = browserCommand('will_be_interrupted');
    ext.close();
    await expect(p).rejects.toThrow('连接已断开');
  });

  it('同 socket 串行多条命令各自配对（request_id 不串线）', async () => {
    const ext = await connectExt(ensureBridgeToken());
    await ext.next();
    const p1 = browserCommand('ping');
    const p2 = browserCommand('get_tabs');
    await ext.answer((m) => ({ request_id: m.request_id as string, ok: true, data: { seq: 1 } }));
    await ext.answer((m) => ({ request_id: m.request_id as string, ok: true, data: { seq: 2 } }));
    await expect(p1).resolves.toEqual({ seq: 1 });
    await expect(p2).resolves.toEqual({ seq: 2 });
    ext.close();
    await until(() => bridgeStatus().connected === false);
  });
});
