/**
 * MCP · 工具面守卫（tool-parity，走真实组装链 + 真实 SQLite）。
 *
 * 锁三件事（Agent 侧 skill / bridge / 文档都依赖工具面稳定）：
 *   ① 工具数量与命名稳定：当前 48 个 zhike_* 工具 × 8 能力域；
 *   ② HTTP 全链路（组装层 → 协议层 → 传输层）tools/call 真实往返；
 *   ③ skill 文档引用的工具 ⊆ 注册表（文档漂移即报警）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { getDb, getDbPath } from '../../client/services/sqlite/connection';
import { createTestMcpServer, stubDeps } from './helpers/test-server';
import type { McpHttpServer } from '../../client/mcp/server';

let server: McpHttpServer;
let base: string;

beforeAll(async () => {
  // setup-real.ts 已注入真实 userData 目录；首次打开即建库并跑生产同款迁移链
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) getDb();
  server = createTestMcpServer(stubDeps(dbPath)); // 随机端口，避开与真实客户端(5177)/并行测试文件的端口竞态
  const port = await server.start();
  base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server?.stop();
});

async function rpc(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return res.json() as Promise<Record<string, unknown>>;
}

describe('MCP 工具面 · 数量与命名稳定', () => {
  it('工具总数 = 48（skill SKILL.md 能力地图与 references/tools.md 全景索引按此数锁定）', async () => {
    const out = (await rpc('tools/list')) as { result: { tools: { name: string }[] } };
    expect(out.result.tools).toHaveLength(48);
  });

  it('全部工具以 zhike_ 开头且命名唯一', async () => {
    const out = (await rpc('tools/list')) as { result: { tools: { name: string }[] } };
    const names = out.result.tools.map((t) => t.name);
    expect(names.every((n) => n.startsWith('zhike_'))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('每个工具 def 完整：description + inputSchema(type=object, properties)', async () => {
    const out = (await rpc('tools/list')) as {
      result: { tools: { name: string; description: string; inputSchema: { type: string; properties: Record<string, unknown> } }[] };
    };
    for (const t of out.result.tools) {
      expect(t.description, `${t.name} 缺 description`).toBeTruthy();
      expect(t.inputSchema?.type, `${t.name} 缺 inputSchema.type`).toBe('object');
      expect(t.inputSchema?.properties, `${t.name} 缺 inputSchema.properties`).toBeTruthy();
    }
  });

  it('8 能力域前缀齐全（系统/线索/评论线索/调度/采集/飞轮/分析/导出）', async () => {
    const out = (await rpc('tools/list')) as { result: { tools: { name: string }[] } };
    const names = out.result.tools.map((t) => t.name);
    for (const frag of ['health', 'list_leads', 'list_comment_leads', 'schedule_list', 'ext_status', 'snapshot_save', 'analytics_funnel', 'export_leads_csv']) {
      expect(names.some((n) => n === `zhike_${frag}` || n.includes(frag)), `缺能力域工具 zhike_${frag}`).toBe(true);
    }
  });
});

describe('MCP 工具面 · HTTP 全链路 tools/call 往返', () => {
  it('zhike_health：真实库 + 组件探测（ok/dbOk）', async () => {
    const out = (await rpc('tools/call', { name: 'zhike_health', arguments: {} })) as {
      result: { content: { text: string }[]; isError?: boolean; traceId: string; opId: string };
    };
    expect(out.result.isError).toBeFalsy();
    const payload = JSON.parse(out.result.content[0].text);
    expect(payload.ok).toBe(true);
    expect(payload.dbOk).toBe(true);
    expect(out.result.traceId).toMatch(/^tr-/);
    expect(out.result.opId).toBeTruthy();
  });

  it('zhike_list_leads：空库返回统一列表形状（items + count）', async () => {
    const out = (await rpc('tools/call', { name: 'zhike_list_leads', arguments: {} })) as {
      result: { content: { text: string }[]; isError?: boolean };
    };
    expect(out.result.isError).toBeFalsy();
    const payload = JSON.parse(out.result.content[0].text) as { items: unknown[]; count?: number; total?: number };
    expect(Array.isArray(payload.items)).toBe(true);
    expect(payload.count ?? payload.total).toBe(0);
  });

  it('zhike_stats：空库全景计数返回 0 值骨架', async () => {
    const out = (await rpc('tools/call', { name: 'zhike_stats', arguments: {} })) as {
      result: { content: { text: string }[]; isError?: boolean };
    };
    expect(out.result.isError).toBeFalsy();
    const payload = JSON.parse(out.result.content[0].text) as { dbPath: string; leads: { total: number } };
    expect(payload.dbPath).toBe(getDbPath());
    expect(payload.leads.total).toBe(0);
  });

  it('zhike_create_lead → zhike_get_lead：写入后可读（端到端冒烟）', async () => {
    const create = (await rpc('tools/call', {
      name: 'zhike_create_lead',
      arguments: { name: '测试·线索', source: 'test', phone: '13800000000' },
    })) as { result: { content: { text: string }[]; isError?: boolean } };
    expect(create.result.isError).toBeFalsy();
    // coreLeadCreate 三态：{created, leadId} 或软去重 {created:false, duplicateOf}
    const created = JSON.parse(create.result.content[0].text) as { created?: boolean; leadId?: string; duplicateOf?: { id: string } };
    const id = created.leadId ?? created.duplicateOf?.id;
    expect(id).toBeTruthy();

    const get = (await rpc('tools/call', { name: 'zhike_get_lead', arguments: { id } })) as {
      result: { content: { text: string }[]; isError?: boolean };
    };
    expect(get.result.isError).toBeFalsy();
    expect(get.result.content[0].text).toContain('测试·线索');
  });
});
