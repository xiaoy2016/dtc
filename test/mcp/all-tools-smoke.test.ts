/**
 * MCP · 全工具冒烟（all-tools smoke）。
 *
 * tools/list 返回什么就调什么——从每个工具的 inputSchema 自动推导最小合法入参
 * （required 字段：enum 取首值；string/number/boolean/object/array 按类型取代表值），
 * 经真实 HTTP 全链路逐个 tools/call。冒烟判据（逐工具断言）：
 *   ① HTTP 200 + JSON-RPC result 信封（协议层零错误：无 -32601/-32602/-32700）；
 *   ② result.content 非空；若 isError=true 必须有可读中文错误（Agent 可自我纠正）；
 *   ③ traceId/opId 留痕齐全。
 * 业务错误（如采集域需在线桥）不算失败——接口存在、参数被受理、信封正确即冒烟通过。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';

import { getDb, getDbPath } from '../../client/services/sqlite/connection';
import { createTestMcpServer, stubDeps } from './helpers/test-server';
import type { McpHttpServer } from '../../client/mcp/server';

let server: McpHttpServer;
let base: string;

beforeAll(async () => {
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) getDb();
  server = createTestMcpServer(stubDeps(dbPath)); // 随机端口，避免并行测试文件的固定段端口竞态
  const port = await server.start();
  base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server?.stop();
});

async function rpc(method: string, params?: Record<string, unknown>): Promise<Record<string, any>> {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  expect(res.status, `${method} 应为 HTTP 200`).toBe(200);
  return res.json() as Promise<Record<string, any>>;
}

/** 从 inputSchema 自动推导最小合法入参 */
function minimalArgs(schema: { properties: Record<string, any>; required?: string[] }): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const key of schema.required ?? []) {
    const prop: { enum?: unknown[]; type?: string } = schema.properties[key] ?? {};
    if (Array.isArray(prop.enum) && prop.enum.length > 0) args[key] = prop.enum[0];
    else if (prop.type === 'number') args[key] = 1;
    else if (prop.type === 'boolean') args[key] = true;
    else if (prop.type === 'object') args[key] = {};
    else if (prop.type === 'array') args[key] = [];
    else args[key] = 'smoke-test';
  }
  return args;
}

describe('MCP 全工具冒烟（每个工具至少真实调用一次）', () => {
  it('全部工具逐一冒烟：协议信封正确 + 留痕齐全 + 业务错误可读', async () => {
    const listed = (await rpc('tools/list')) as { result: { tools: { name: string; inputSchema: any }[] } };
    const tools = listed.result.tools;
    expect(tools.length, '工具面数量').toBeGreaterThanOrEqual(48);

    const failures: string[] = [];
    const called: string[] = [];
    for (const def of tools) {
      const name = def.name;
      try {
        const out = await rpc('tools/call', { name, arguments: minimalArgs(def.inputSchema) });
        if (out.error) throw new Error(`协议级错误：${JSON.stringify(out.error)}`);
        if (!out.result) throw new Error('缺 result 信封');
        const content: unknown = out.result.content;
        if (!Array.isArray(content) || content.length === 0) throw new Error('content 为空');
        if (out.result.isError) {
          const text: string = content[0]?.text ?? '';
          if (!text.includes('错误')) throw new Error(`isError 但错误信息不可读：${text.slice(0, 80)}`);
        }
        if (!/^tr-/.test(out.result.traceId ?? '')) throw new Error('缺 traceId');
        if (!out.result.opId) throw new Error('缺 opId');
        called.push(name);
      } catch (e) {
        failures.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    expect(failures, `冒烟失败的工具（${failures.length}/${tools.length}）：\n${failures.join('\n')}`).toEqual([]);
    expect(called.length, '实际完成调用').toBe(tools.length);
  });
});
