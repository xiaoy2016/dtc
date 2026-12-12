/**
 * MCP · JSON-RPC 协议层单测（client/mcp/server/jsonrpc.ts）。
 *
 * 锁住协议契约（Agent 侧 skill/bridge 依赖，破坏即全链路失联）：
 *   - method 分发：initialize / notifications/* / ping / tools/list / tools/call
 *   - 错误码：未知工具 -32602、未知方法 -32601
 *   - tools/call 出参包裹：content[0].text = 结果 JSON、traceId/opId 留痕、业务错误 isError
 */
import { describe, expect, it } from 'vitest';
import { createRpcRouter, PROTOCOL_VERSION, type JsonRpcRequest } from '../../client/mcp/server/jsonrpc';
import type { McpTool } from '../../client/mcp/api/tools/shared';

/** 最小工具桩：记录调用，返回固定形状 */
function makeTool(name: string, run: (args: Record<string, unknown>) => unknown): McpTool {
  return {
    def: { name, description: `stub ${name}`, inputSchema: { type: 'object', properties: {} } },
    run,
  };
}

function makeRouter(tools: McpTool[]) {
  const map = new Map(tools.map((t) => [t.def.name, t]));
  const router = createRpcRouter({ tools: map, deps: { dbPath: '/tmp/fake-ops.db' }, startedAt: Date.now() });
  return (msg: JsonRpcRequest) => router(msg);
}

describe('MCP JSON-RPC 协议层', () => {
  it('initialize：回显 protocolVersion + serverInfo（zhike-dtc）', async () => {
    const call = makeRouter([]);
    const out = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION } });
    expect(out?.result?.protocolVersion).toBe('2024-11-05');
    expect(out?.result?.serverInfo?.name).toBe('zhike-dtc');
    expect(out?.result?.capabilities).toEqual({ tools: {} });
    // 未传 protocolVersion 时回退默认值
    const out2 = await call({ jsonrpc: '2.0', id: 2, method: 'initialize' });
    expect(out2?.result?.protocolVersion).toBe('2024-11-05');
  });

  it('通知类消息返回 null（transport 层回 204，无需应答）', async () => {
    const call = makeRouter([]);
    await expect(call({ jsonrpc: '2.0', method: 'notifications/initialized' })).resolves.toBeNull();
    await expect(call({ jsonrpc: '2.0', method: 'notifications/cancelled' })).resolves.toBeNull();
  });

  it('ping：返回空 result（无 id 的 ping 也应有应答，实测 HTTP 200）', async () => {
    const call = makeRouter([]);
    const out = await call({ jsonrpc: '2.0', method: 'ping' });
    expect(out?.result).toEqual({});
  });

  it('tools/list：返回全部工具 def（name/description/inputSchema）', async () => {
    const call = makeRouter([makeTool('zhike_alpha', () => ({})), makeTool('zhike_beta', () => ({}))]);
    const out = await call({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const names = out?.result?.tools?.map((t) => t.name);
    expect(names).toEqual(['zhike_alpha', 'zhike_beta']);
    expect(out?.result?.tools?.[0].inputSchema).toEqual({ type: 'object', properties: {} });
  });

  it('tools/call 未知工具 → -32602（可读 message）', async () => {
    const call = makeRouter([]);
    const out = await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'zhike_not_exist', arguments: {} } });
    expect(out?.error?.code).toBe(-32602);
    expect(out?.error?.message).toContain('zhike_not_exist');
  });

  it('tools/call 成功：结果 JSON 进 content[0].text，携带 traceId/opId 留痕', async () => {
    const call = makeRouter([makeTool('zhike_echo', (args) => ({ echo: args.a ?? null, ok: true }))]);
    const out = await call({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'zhike_echo', arguments: { a: 'hi' } },
    });
    const text = out?.result?.content?.[0]?.text ?? '';
    expect(JSON.parse(text)).toEqual({ echo: 'hi', ok: true });
    expect(out?.result?.traceId).toBeTruthy();
    expect(out?.result?.opId).toBeTruthy();
  });

  it('tools/call 业务抛错 → isError:true 的工具结果（非 JSON-RPC error），便于 Agent 自我纠正', async () => {
    const call = makeRouter([makeTool('zhike_boom', () => { throw new Error('缺少必填参数 id'); })]);
    const out = await call({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'zhike_boom', arguments: {} } });
    expect(out?.error).toBeUndefined();
    expect(out?.result?.isError).toBe(true);
    expect(out?.result?.content?.[0]?.text).toContain('缺少必填参数 id');
  });

  it('tools/call 上游传 traceId 则沿用（串联多轮），缺省自动新建', async () => {
    const call = makeRouter([makeTool('zhike_echo', () => ({}))]);
    const withTrace = await call({
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'zhike_echo', traceId: 'tr-fixed-1' },
    });
    expect(withTrace?.result?.traceId).toBe('tr-fixed-1');
    const fresh = await call({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'zhike_echo' } });
    expect(fresh?.result?.traceId).toMatch(/^tr-/);
    expect(fresh?.result?.traceId).not.toBe('tr-fixed-1');
  });

  it('未知方法：带 id → -32601；不带 id（通知）→ null', async () => {
    const call = makeRouter([]);
    const out = await call({ jsonrpc: '2.0', id: 9, method: 'bogus/method' });
    expect(out?.error?.code).toBe(-32601);
    await expect(call({ jsonrpc: '2.0', method: 'bogus/method' })).resolves.toBeNull();
  });
});
