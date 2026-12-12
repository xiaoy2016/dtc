/**
 * MCP · HTTP 传输层单测（client/mcp/server/http.ts）。
 *
 * preferScan=false（测试 fixture 模式，随机端口、不写端口文件）下的信封契约：
 *   - GET /health：{ ok, port, uptimeMs, dbPath, userDataDir }
 *   - POST /mcp：JSON-RPC 透传；坏 JSON → -32700；通知 → 204；其余路径 → 404
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpTransport, type HttpTransport } from '../../client/mcp/server/http';
import type { JsonRpcRequest, JsonRpcResponse } from '../../client/mcp/server/jsonrpc';

const stubRouter = async (msg: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
  if (msg.method === 'notifications/initialized') return null;
  return { jsonrpc: '2.0', id: msg.id, result: {} };
};

let transport: HttpTransport | null = null;

async function start(): Promise<{ t: HttpTransport; port: number; base: string }> {
  transport = createHttpTransport({ dbPath: '/tmp/fake-ops.db', router: stubRouter, preferScan: false });
  const port = await transport.start();
  return { t: transport, port, base: `http://127.0.0.1:${port}` };
}

afterEach(() => {
  transport?.stop();
  transport = null;
});

describe('MCP HTTP 传输层', () => {
  it('start：随机端口绑定 127.0.0.1，端口文件不写（测试模式无 ZHIKE_USER_DATA_DIR 影响由 setup 注入，此处只验可连通）', async () => {
    const { port, base } = await start();
    expect(port).toBeGreaterThan(0);
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
  });

  it('GET /health：暴露 ok/port/uptimeMs/dbPath，供 bridge 探测「连的是同一个库」', async () => {
    const { base, port } = await start();
    const body = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.port).toBe(port);
    expect(body.dbPath).toBe('/tmp/fake-ops.db');
    expect(typeof body.uptimeMs).toBe('number');
  });

  it('POST /mcp：JSON-RPC 请求透传给 router 并原样返回应答', async () => {
    const { base } = await start();
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('POST /mcp：坏 JSON → 200 信封 + -32700（传输层不抛 5xx，Agent 可读）', async () => {
    const { base } = await start();
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not-json' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.error.code).toBe(-32700);
    expect(body.error.message).toContain('JSON 解析失败');
  });

  it('POST /mcp：通知（router 回 null）→ 204 无应答', async () => {
    const { base } = await start();
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(res.status).toBe(204);
  });

  it('其余路由 → 404（GET /mcp、POST /health、任意路径均不受理）', async () => {
    const { base } = await start();
    expect((await fetch(`${base}/mcp`)).status).toBe(404);
    expect((await fetch(`${base}/health`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('stop：关闭后端口不再受理', async () => {
    const { t, base } = await start();
    t.stop();
    await expect(fetch(`${base}/health`)).rejects.toThrow();
  });
});
