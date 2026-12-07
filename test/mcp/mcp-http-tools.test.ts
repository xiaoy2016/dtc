/**
 * 客户端内嵌 MCP 工具面回归测试（v13.1-G3 门禁补全）
 *
 * 被测：client/services/mcp-http/tools.ts（工具注册表）+ server.ts（HTTP JSON-RPC）。
 * 目的：锁住工具面契约 ——
 *   ① 工具数量与命名稳定（Agent 侧 skill/references 依赖）；
 *   ② 域工具（调度、采集/溯源）正确委托注入的 service 层、参数校验正确；
 *   ③ 域未注入时给可读错误（不静默）；
 *   ④ HTTP 层：initialize/tools/list/tools/call/未知工具/通知 204/健康探测。
 * db 工具 SQL 语义由 mcp-fulltest 用例锁定，这里只做冒烟往返。
 * 注：采集执行/截图/OCR/账号浏览器域工具已随 Playwright 通道删除（2026-12 做减法），
 *    rpa 复核/YouTube API/工作流域已随职责切分删除（2026-12：WorkBuddy 大脑 + DTC 执行台），
 *    本测试按域前缀断言其不再出现在工具面。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

import { getDb, getDbPath } from '../../client/services/db/connection';
// 迁移注册链：v9/v10（comment-rpa/db）、v11（schedule-db）、v14/v15（collect）在各域模块加载时注册——
// 只导 connection 只会跑到 v8；真实库需要全量迁移（v12 workflow 迁移已随通道删除跳过）
import '../../client/services/comment-rpa/db';
import '../../client/services/comment-rpa/schedule-db';
import '../../client/services/collect/db';
import { collectStore } from '../../client/services/collect/db';
import { createTools, registerDomainTools, registerAnalyticsTools, registerExportTools, type McpHttpDeps } from '../../client/services/mcp-http/tools';
import { createMcpHttpServer } from '../../client/services/mcp-http/server';
import { buildLeadsCsv, csvField, LEADS_CSV_COLUMNS } from '../../client/services/mcp-http/export-csv';

/* ---------------- fixture 库（与 connection.ts 同构的最小 schema） ---------------- */

let tmpDir: string;
let dbPath: string;

beforeAll(() => {
  // 去 mock 化：不再手搭最小 schema（会与真实迁移链漂移），直接用真实 ops.db
  //（setup-real.ts 分配的真实 userData 目录 + 生产同款 better-sqlite3 + v1→v12 真迁移）
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhike-mcp-http-'));
  dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) {
    getDb(); // 首次打开即建库并跑全量迁移
  }
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/* ---------------- 域依赖桩（记录调用，验证委托） ---------------- */

function makeDeps(): McpHttpDeps & { calls: Record<string, unknown[]> } {
  const calls: Record<string, unknown[]> = {};
  const spy = (key: string, ret: unknown) => (...args: unknown[]) => { calls[key] = args; return ret; };
  return {
    dbPath,
    appInfo: { version: '0.13.0', platform: 'darwin' },
    calls,
    scheduler: {
      list: spy('scheduler.list', []),
      set: spy('scheduler.set', { id: 'sched-1' }),
      toggle: spy('scheduler.toggle', { id: 'sched-1', enabled: false }),
      runNow: spy('scheduler.runNow', { triggered: true }),
    },
    collect: {
      extStatus: spy('collect.extStatus', { listening: true, port: 8765, connected: false, tokenHint: 'ab12cd…' }),
      extToken: spy('collect.extToken', { token: 'a'.repeat(64), hint: 'aaaaaa…' }),
      extSnapshot: spy('collect.extSnapshot', { title: '页面', url: 'https://x', anchorsSample: [], topSelectors: [] }),
      ruleSet: spy('collect.ruleSet', { id: 'rule-1', name: '规则', version: 1, updatedAt: '2026-12-06' }),
      ruleList: spy('collect.ruleList', [{ id: 'rule-1', name: '规则', version: 1, startUrls: [], fields: 1, updatedAt: '2026-12-06' }]),
      extTaskRun: spy('collect.extTaskRun', { started: true, taskId: 'task-1', ruleId: 'rule-1', total: 1, status: 'Running' }),
      taskStatus: spy('collect.taskStatus', { task: { id: 'task-1', status: 'Done', total: 1, done: 1, failed: 0 }, items: [] }),
      taskList: spy('collect.taskList', [{ id: 'task-1', status: 'Done' }]),
      taskRetry: spy('collect.taskRetry', { reset: 1, started: true }),
      taskPause: spy('collect.taskPause', { paused: true, taskId: 'task-1' }),
      datasetList: spy('collect.datasetList', { count: 1, records: [{ id: 'ds-1', record: { title: 'A' } }] }),
      datasetExport: spy('collect.datasetExport', { file: '/tmp/ds.csv', count: 2, bytes: 100 }),
      trace: spy('collect.trace', { entry: 'task', found: true, channel: 'extension-engine', chains: [], audit: [] }),
    },
  };
}

/** 域未注入时的纯 db 工具面 */
function makeBaseDeps(): McpHttpDeps {
  return { dbPath, appInfo: { version: 'test' } };
}

describe('工具面数量与命名（契约锁定）', () => {
  it('仅 db 层：17 个工具（15 db（含 list_comment_captures/write_comment_leads/update_strategy_step）+ health + app_info）', () => {
    const { tools } = createTools(makeBaseDeps());
    expect(tools.size).toBe(17);
    expect(tools.has('zhike_stats')).toBe(true);
    expect(tools.has('zhike_health')).toBe(true);
    expect(tools.has('zhike_update_strategy_step')).toBe(true);
    expect(tools.has('zhike_rpa_approve')).toBe(false);
  });

  it('域依赖注入后：37 个工具（+4 调度 +16 采集（含 zhike_trace 溯源）；日报在导出域）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    expect(tools.size).toBe(37);
    for (const n of ['zhike_schedule_list', 'zhike_schedule_set', 'zhike_schedule_toggle', 'zhike_schedule_run_now',
      'zhike_ext_status', 'zhike_ext_token', 'zhike_ext_snapshot', 'zhike_ext_tabs', 'zhike_ext_open', 'zhike_ext_close',
      'zhike_rule_set', 'zhike_rule_list', 'zhike_ext_task_run',
      'zhike_task_status', 'zhike_task_list', 'zhike_task_retry', 'zhike_task_pause',
      'zhike_dataset_list', 'zhike_dataset_export', 'zhike_trace']) {
      expect(tools.has(n)).toBe(true);
    }
    // 已删域不再出现在工具面（Playwright 执行/账号浏览器/OCR/截图做减法；rpa 复核/YouTube API/工作流随职责切分删除）
    for (const n of [...tools.keys()]) {
      expect(n.startsWith('zhike_ocr_')).toBe(false);
      expect(n.startsWith('zhike_accounts_')).toBe(false);
      expect(n.startsWith('zhike_screenshot')).toBe(false);
      expect(n.startsWith('zhike_rpa_')).toBe(false);
      expect(n.startsWith('zhike_youtube_api')).toBe(false);
      expect(n.startsWith('workflow_')).toBe(false);
    }
  });

  it('所有工具 def 三要素齐全（name/description/inputSchema.type=object）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    for (const t of tools.values()) {
      expect(t.def.name).toMatch(/^zhike_/);
      expect(t.def.description.length).toBeGreaterThan(5);
      expect(t.def.inputSchema.type).toBe('object');
    }
  });
});

describe('域工具委托注入层（零逻辑重复）', () => {
  it('zhike_schedule_set：name/cronExpr 必填、kind 校验（v14.0）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    expect(() => tools.get('zhike_schedule_set')!.run({ input: { name: 'x' } })).toThrow('cronExpr');
    expect(() => tools.get('zhike_schedule_set')!.run({ input: { name: 'x', cronExpr: '* * * * *', kind: 'bad' } })).toThrow('kind 仅允许');
    tools.get('zhike_schedule_set')!.run({ input: { name: '日采', cronExpr: '0 9 * * *', kind: 'rpa-capture', payload: { targets: [] } } });
    expect(deps.calls['scheduler.set']).toEqual([{ name: '日采', cronExpr: '0 9 * * *', kind: 'rpa-capture', payload: { targets: [] } }]);
  });

  it('zhike_schedule_toggle / run_now：透传 id + enabled', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    tools.get('zhike_schedule_toggle')!.run({ id: 's1', enabled: false });
    tools.get('zhike_schedule_run_now')!.run({ id: 's1' });
    expect(deps.calls['scheduler.toggle']).toEqual(['s1', false]);
    expect(deps.calls['scheduler.runNow']).toEqual(['s1']);
    expect(() => tools.get('zhike_schedule_toggle')!.run({ id: 's1' })).toThrow('enabled');
  });

  it('采集域委托：ext_tabs 异步委托必须 await 后包成 {items,count}（v17.1 回归）', async () => {
    const deps = makeDeps();
    // 真实 collectFacade.extTabs() 是 async（browserCommand 走 ws 往返），桩用 Promise 模拟，
    // 防止 listShape 把 Promise 当数组误包成 {items:{},tabs:{}}（2026-12-07 真机采集暴露）。
    (deps.collect as Record<string, unknown>).extTabs = async () => ([{ id: 1, title: 'T', url: 'https://x' }]);
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    const out = await tools.get('zhike_ext_tabs')!.run({});
    expect(Array.isArray((out as { items: unknown }).items)).toBe(true);
    expect((out as { count: number }).count).toBe(1);
  });

  it('采集域委托：ext_status/ext_token/ext_snapshot/rule_set/rule_list 透传', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    const status = tools.get('zhike_ext_status')!.run({}) as { connected: boolean };
    expect(status.connected).toBe(false);
    expect(deps.calls['collect.extStatus']).toEqual([]);
    tools.get('zhike_ext_token')!.run({});
    tools.get('zhike_ext_snapshot')!.run({ tabId: 7 });
    tools.get('zhike_ext_snapshot')!.run({});
    // spy 记录最后一次调用的参数数组
    expect(deps.calls['collect.extSnapshot']).toEqual([{}]);
    tools.get('zhike_rule_set')!.run({ rule: { name: '规则', startUrls: ['https://x'], fields: [] } });
    expect(deps.calls['collect.ruleSet']).toEqual([{ name: '规则', startUrls: ['https://x'], fields: [] }]);
    expect(() => tools.get('zhike_rule_set')!.run({})).toThrow('rule');
    tools.get('zhike_rule_list')!.run({});
    expect(deps.calls['collect.ruleList']).toEqual([]);
  });

  it('采集域委托：ext_task_run（ruleId|rule 校验）与 task_* / dataset_* 透传', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    tools.get('zhike_ext_task_run')!.run({ ruleId: 'rule-1' });
    tools.get('zhike_ext_task_run')!.run({ rule: { name: 'x', startUrls: [], fields: [] }, urls: ['https://y'] });
    expect(deps.calls['collect.extTaskRun']).toEqual([{ rule: { name: 'x', startUrls: [], fields: [] }, urls: ['https://y'] }]); // 最后一次调用
    expect(() => tools.get('zhike_ext_task_run')!.run({})).toThrow('ruleId 或 rule');
    tools.get('zhike_task_status')!.run({ taskId: 'task-1' });
    tools.get('zhike_task_list')!.run({ limit: 10 });
    tools.get('zhike_task_list')!.run({});
    tools.get('zhike_task_retry')!.run({ taskId: 'task-1' });
    tools.get('zhike_task_pause')!.run({ taskId: 'task-1' });
    expect(deps.calls['collect.taskStatus']).toEqual(['task-1']);
    expect(deps.calls['collect.taskList']).toEqual([50]); // 最后一次 run({}) → 默认 50
    expect(deps.calls['collect.taskRetry']).toEqual(['task-1']);
    expect(deps.calls['collect.taskPause']).toEqual(['task-1']);
    expect(() => tools.get('zhike_task_status')!.run({})).toThrow('taskId');
    tools.get('zhike_dataset_list')!.run({ taskId: 'task-1', limit: 5 });
    tools.get('zhike_dataset_list')!.run({});
    expect(deps.calls['collect.datasetList']).toEqual([{}]); // 最后一次调用
    tools.get('zhike_dataset_export')!.run({ taskId: 'task-1' });
    expect(deps.calls['collect.datasetExport']).toEqual([{ taskId: 'task-1', outPath: undefined, exportDir: undefined, dbDir: expect.any(String) }]);
    expect(() => tools.get('zhike_dataset_export')!.run({})).toThrow('taskId');
    // zhike_trace：三选一透传 + 缺参/多参校验
    tools.get('zhike_trace')!.run({ leadId: 'mcp-1' });
    tools.get('zhike_trace')!.run({ taskId: 'task-1' });
    tools.get('zhike_trace')!.run({ datasetId: 'ds-1' });
    expect(deps.calls['collect.trace']).toEqual([{ datasetId: 'ds-1' }]); // 最后一次调用
    expect(() => tools.get('zhike_trace')!.run({})).toThrow('三选一');
    expect(() => tools.get('zhike_trace')!.run({ leadId: 'a', taskId: 'b' })).toThrow('只能提供一个');
  });

  it('域未注入：run 给可读错误，不静默', () => {
    const { tools } = createTools(makeBaseDeps());
    expect(() => tools.get('zhike_health')!.run({})).not.toThrow(); // 系统域恒在
    // rpa 复核工具注册在 registerDomainTools，未注入时根本不在表里 → 未知工具错误由 server 层给
    expect(tools.has('zhike_rpa_approve')).toBe(false);
  });
});

describe('系统域与 db 冒烟（fixture 库）', () => {
  it('zhike_health：ok + dbOk + uptime', () => {
    const { tools } = createTools(makeBaseDeps());
    const out = tools.get('zhike_health')!.run({}) as { ok: boolean; dbOk: boolean };
    expect(out.ok).toBe(true);
    expect(out.dbOk).toBe(true);
  });

  it('zhike_app_info：版本注入透传', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    const out = tools.get('zhike_app_info')!.run({}) as { version: string };
    expect(out.version).toBe('0.13.0');
  });

  it('create → list 往返（SQL 语义冒烟，全量由 mcp-fulltest 锁）', () => {
    const { tools } = createTools(makeBaseDeps());
    const created = tools.get('zhike_create_lead')!.run({
      name: '张三', source: '小红书', phone: '13800000001', demand: '装修需求',
    }) as { created: boolean; leadId: string };
    expect(created.created).toBe(true);
    const listed = tools.get('zhike_list_leads')!.run({ keyword: '张三' }) as { count: number };
    expect(listed.count).toBeGreaterThanOrEqual(1);
  });
});

describe('WorkBuddy 分工工具（v2026-12 职责切分：DTC 采集存储，WorkBuddy 读原始→分析→写线索）', () => {
  it('zhike_list_comment_captures：grade/keyword/runId 过滤 + limit clamp', () => {
    const { tools } = createTools(makeBaseDeps());
    const d = new DatabaseSync(dbPath);
    const cap = (id: string, author: string, text: string, grade: string) =>
      d.prepare(`INSERT INTO comment_capture
          (id, run_id, platform, source_url, author_name, comment_text, captured_at, script_version, grade, review_status)
        VALUES (?, 'run-cap-x', 'PublicDouyin', ?, ?, ?, '2020-01-01T00:00:00.000Z', '1.1.0', ?, 'pending')`)
        .run(id, `https://x/v/${id}`, author, text, grade);
    cap('cap-1', '作者甲', '多少钱', 'high');
    cap('cap-2', '作者乙', '天气不错', 'irrelevant');
    d.close();

    const byKeyword = tools.get('zhike_list_comment_captures')!.run({ keyword: '作者甲' }) as {
      count: number;
      records: Array<{ id: string; grade: string; sourceUrl: string; hitReasons: string[] }>;
    };
    expect(byKeyword.count).toBe(1);
    expect(byKeyword.records[0].id).toBe('cap-1');
    expect(byKeyword.records[0].grade).toBe('high');
    expect(byKeyword.records[0].sourceUrl).toBe('https://x/v/cap-1');
    expect(byKeyword.records[0].hitReasons).toEqual([]);

    const byGrade = tools.get('zhike_list_comment_captures')!.run({ grade: 'high', keyword: '作者甲' }) as { count: number };
    expect(byGrade.count).toBe(1);
    const byRun = tools.get('zhike_list_comment_captures')!.run({ runId: 'run-cap-x' }) as { count: number };
    expect(byRun.count).toBe(2);
    // 非法 grade 抛错
    expect(() => tools.get('zhike_list_comment_captures')!.run({ grade: 'bad' })).toThrow('grade');
  });

  it('zhike_write_comment_leads：authorKey 归一化聚合 + 分析轨迹 + trace 审计', () => {
    const { tools } = createTools(makeBaseDeps());
    const out = tools.get('zhike_write_comment_leads')!.run({
      leads: [
        { platform: 'PublicYouTube', authorName: 'Ａｌｉｃｅ', commentText: '多少钱', intentScore: 80, intentSignals: ['询价'], summary: '高意向', suggestedReply: '您好', analysisNote: '购买意向明确' },
        { platform: 'PublicYouTube', authorName: 'alice', commentText: '求报价', intentScore: 60 },
      ],
      source: { taskId: 'task-cap', datasetId: 'ds-cap' },
    }) as { created: number; updated: number; records: Array<{ id: string }> };
    expect(out.created).toBe(1); // 全角Ａｌｉｃｅ 与 alice 归一为同一 authorKey → 1 新建 + 1 聚合
    expect(out.updated).toBe(1);
    const d = new DatabaseSync(dbPath);
    const row = d.prepare(`SELECT * FROM comment_leads WHERE platform = 'PublicYouTube'`).get() as Record<string, unknown>;
    expect(row.author_key).toBe('PublicYouTube::alice');
    expect(row.comment_count).toBe(2);
    expect(row.intent_score).toBe(80); // score 取最高
    const logs = JSON.parse(String(row.execution_log)) as Array<{ action: string; result?: string }>;
    expect(logs[0].action).toBe('analyze');
    expect(logs[0].result).toBe('购买意向明确');
    const audit = d.prepare(`SELECT * FROM rpa_audit_log WHERE run_id = ? AND event = 'trace'`).all(String(row.id)) as Array<{ detail: string }>;
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit[0].detail).toContain('taskId=task-cap');
    expect(audit[0].detail).toContain('datasetId=ds-cap');
    d.close();
  });

  it('zhike_write_comment_leads：缺 leads / 条目缺必填字段 / 超 200 条 抛错', () => {
    const { tools } = createTools(makeBaseDeps());
    expect(() => tools.get('zhike_write_comment_leads')!.run({})).toThrow('leads');
    expect(() => tools.get('zhike_write_comment_leads')!.run({ leads: [{ platform: 'x' }] })).toThrow('leads[0]');
    expect(() => tools.get('zhike_write_comment_leads')!.run({ leads: new Array(201).fill({ platform: 'x', authorName: 'a', commentText: 'b' }) })).toThrow('200');
  });

  it('v17.6 跟进策略：写入带策略 → 列表读回 → update 补写 → import 搬运到 CRM', () => {
    const { tools } = createTools(makeBaseDeps());
    const strategy = {
      version: 1, intentLevel: 'high', intentScore: 82,
      rationale: '下月交房且追问报价', channels: ['私信', '电话'], entryHook: '交房季清单',
      steps: [
        { at: '当天', channel: '评论', action: '破冰', script: '引导私信', goal: '引导私信' },
        { at: '+2天', channel: '私信', action: '发案例', script: '发同小区案例', goal: '问户型' },
        { at: '+5天', channel: '电话', action: '约量尺', script: '约免费量尺', goal: '到店' },
      ],
      nextAction: '私信发案例', nextAt: '2026-12-09',
      generatedAt: '2026-12-07T10:30:00.000Z', generatedBy: 'workbuddy',
    };
    const out = tools.get('zhike_write_comment_leads')!.run({
      leads: [{ platform: 'PublicDouyin', authorName: '策略HTTP测试', commentText: '交房求报价', intentScore: 82, followUpStrategy: strategy }],
    }) as { created: number; records: Array<{ id: string }> };
    expect(out.created).toBe(1);

    const listed = tools.get('zhike_list_comment_leads')!.run({ limit: 100 }) as {
      items: Array<{ id: string; author_name: string; follow_up_strategy?: typeof strategy }>;
    };
    const row = listed.items.find((c) => c.author_name === '策略HTTP测试');
    expect(row, 'HTTP 写入带策略的评论线索未找到');
    expect(row?.follow_up_strategy?.intentLevel).toBe('high');
    expect(row?.follow_up_strategy?.steps).toHaveLength(3);

    // update 补写（改等级）且不传时保持
    tools.get('zhike_update_comment_lead')!.run({ id: row!.id, followUpStrategy: { ...strategy, intentLevel: 'medium' } });
    const after = tools.get('zhike_list_comment_leads')!.run({ limit: 100 }) as {
      items: Array<{ id: string; follow_up_strategy?: typeof strategy }>;
    };
    expect(after.items.find((c) => c.id === row!.id)?.follow_up_strategy?.intentLevel).toBe('medium');

    // import 搬运到 CRM
    const imported = tools.get('zhike_import_comment_lead')!.run({ id: row!.id, grade: 'A', phone: '13700007777' }) as {
      imported: boolean; leadId: string;
    };
    expect(imported.imported).toBe(true);
    const lead = tools.get('zhike_get_lead')!.run({ id: imported.leadId }) as {
      lead: { id: string; followUpStrategy?: typeof strategy };
    };
    expect(lead.lead.followUpStrategy?.intentLevel).toBe('medium');
    expect(lead.lead.followUpStrategy?.steps).toHaveLength(3);
  });

  it('v17.7 update_strategy_step: 回填步骤执行态 → 读回 → 撤销清空 → 校验', () => {
    const { tools } = createTools(makeBaseDeps());
    const strategy = {
      version: 1, intentLevel: 'high', intentScore: 80, rationale: 'r', channels: ['私信'], entryHook: 'h',
      steps: [
        { at: '当天', channel: '评论', action: '破冰', script: 's', goal: 'g' },
        { at: '+2天', channel: '私信', action: '发案例', script: 's', goal: 'g' },
      ],
      nextAction: '发案例', nextAt: '2026-12-09', generatedAt: '2026-12-07T10:30:00.000Z', generatedBy: 'workbuddy',
    };
    const out = tools.get('zhike_write_comment_leads')!.run({
      leads: [{ platform: 'x', authorName: '策略回填HTTP', commentText: '求报价', intentScore: 80, followUpStrategy: strategy }],
    }) as { created: number };
    expect(out.created).toBe(1);
    const listed = tools.get('zhike_list_comment_leads')!.run({ limit: 100 }) as {
      items: Array<{ id: string; author_name: string }>;
    };
    const clId = listed.items.find((c) => c.author_name === '策略回填HTTP')!.id;
    const imported = tools.get('zhike_import_comment_lead')!.run({ id: clId, grade: 'A' }) as { leadId: string };
    const leadId = imported.leadId;

    // 回填 step 0 = done
    const r = tools.get('zhike_update_strategy_step')!.run({
      leadId, stepIndex: 0, status: 'done', result: '已私信', doneAt: '2026-12-07T11:00:00.000Z',
    }) as { updated: boolean };
    expect(r.updated).toBe(true);
    let lead = tools.get('zhike_get_lead')!.run({ id: leadId }) as { lead: { followUpStrategy: typeof strategy } };
    const s0 = lead.lead.followUpStrategy.steps[0] as typeof strategy.steps[0] & {
      status?: string; result?: string; doneAt?: string; operator?: string;
    };
    expect(s0.status).toBe('done');
    expect(s0.result).toBe('已私信');
    expect(s0.operator).toBe('workbuddy');
    expect((lead.lead.followUpStrategy.steps[1] as { status?: string }).status).toBeUndefined();

    // 撤销 pending 清空执行字段
    tools.get('zhike_update_strategy_step')!.run({ leadId, stepIndex: 0, status: 'pending' });
    lead = tools.get('zhike_get_lead')!.run({ id: leadId }) as { lead: { followUpStrategy: typeof strategy } };
    const s0b = lead.lead.followUpStrategy.steps[0] as { status?: string; result?: string; doneAt?: string; operator?: string };
    expect(s0b.status).toBe('pending');
    expect(s0b.result).toBeUndefined();
    expect(s0b.doneAt).toBeUndefined();
    expect(s0b.operator).toBeUndefined();

    // commentLeadId 通道 + skipped
    tools.get('zhike_update_strategy_step')!.run({ commentLeadId: clId, stepIndex: 1, status: 'skipped', result: '未回复' });
    const list2 = tools.get('zhike_list_comment_leads')!.run({ limit: 100 }) as {
      items: Array<{ id: string; follow_up_strategy: { steps: Array<{ status?: string }> } }>;
    };
    expect(list2.items.find((c) => c.id === clId)?.follow_up_strategy.steps[1]?.status).toBe('skipped');

    // 校验：越界 / 双 id / 非法 status
    expect(() => tools.get('zhike_update_strategy_step')!.run({ leadId, stepIndex: 99, status: 'done' })).toThrow('越界');
    expect(() => tools.get('zhike_update_strategy_step')!.run({ leadId, commentLeadId: clId, stepIndex: 0, status: 'done' })).toThrow('二选一');
    expect(() => tools.get('zhike_update_strategy_step')!.run({ stepIndex: 0, status: 'done' })).toThrow();
    expect(() => tools.get('zhike_update_strategy_step')!.run({ leadId, stepIndex: 0, status: 'bogus' })).toThrow('status');
  });

  it('zhike_write_comment_leads：行级 datasetId 精确溯源（P14——trace 只回填该条记录，不再按 URL 全量）', () => {
    // zhike_trace 属采集域：需要完整 deps 注册（makeBaseDeps 只注册线索域）
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    // 采集链种子：1 个任务 + 同 URL 两条 dataset（旧语义按 URL 回填会把两条都带出来）。
    // 时间用 2020（不在日报窗口内，避免污染导出域用例的窗口统计）
    const now = '2020-01-01T00:00:00.000Z';
    const d0 = new DatabaseSync(dbPath);
    d0.prepare(`INSERT INTO capture_tasks (id, rule_id, status, total, done, failed, created_at)
      VALUES ('task-p14', 'rule-p14', 'Done', 1, 1, 0, ?)`).run(now);
    const insDs = d0.prepare(`INSERT INTO dataset (id, task_id, rule_id, url, record_json, dedup_key, captured_at)
      VALUES (?, 'task-p14', 'rule-p14', 'https://v/1', ?, ?, ?)`);
    insDs.run('ds-p14-a', JSON.stringify({ author: '@a', content: '评论A' }), 'dk-p14-a', now);
    insDs.run('ds-p14-b', JSON.stringify({ author: '@b', content: '评论B' }), 'dk-p14-b', now);
    d0.close();

    const out = tools.get('zhike_write_comment_leads')!.run({
      leads: [
        { platform: 'yt', authorName: '@p14a', commentText: '评论A', contentRef: 'https://v/1', datasetId: 'ds-p14-a', intentScore: 60 },
        { platform: 'yt', authorName: '@p14b', commentText: '评论B', contentRef: 'https://v/1', intentScore: 50 }, // 无行级 datasetId → 走 URL 回退
      ],
      source: { taskId: 'task-p14' },
    }) as { created: number; records: Array<{ id: string }> };
    expect(out.created).toBe(2);

    const d = new DatabaseSync(dbPath);
    const idA = String((d.prepare(`SELECT id FROM comment_leads WHERE author_name = '@p14a'`).get() as { id: string }).id);
    const idB = String((d.prepare(`SELECT id FROM comment_leads WHERE author_name = '@p14b'`).get() as { id: string }).id);
    // 行级 dataset_id 落库
    expect(String((d.prepare(`SELECT dataset_id FROM comment_leads WHERE id = ?`).get(idA) as { dataset_id: string }).dataset_id)).toBe('ds-p14-a');
    d.close();

    // trace：带 datasetId 的线索 → 精确 1 行；不带 → URL 回退 2 行（语义保留）。
    // trace 实现在 collectStore（HTTP 工具层只透传 deps.col，测试 deps 为 mock）→ 直接调真实 store
    const traceA = collectStore.trace({ leadId: idA }) as { datasetRows: Array<{ id: string }> };
    expect(traceA.datasetRows.map((r) => r.id)).toEqual(['ds-p14-a']);
    const traceB = collectStore.trace({ leadId: idB }) as { datasetRows: Array<{ id: string }> };
    expect(traceB.datasetRows.map((r) => r.id).sort()).toEqual(['ds-p14-a', 'ds-p14-b']);
  });

  it('zhike_create_lead：sourceRef 溯源审计（trace 事件 run_id=leadId）', () => {
    const { tools } = createTools(makeBaseDeps());
    const out = tools.get('zhike_create_lead')!.run({ name: '溯源客', source: '测试', sourceTaskId: 'task-9', sourceUrl: 'https://x/1' }) as { created: boolean; leadId: string };
    expect(out.created).toBe(true);
    const d = new DatabaseSync(dbPath);
    const audit = d.prepare(`SELECT * FROM rpa_audit_log WHERE run_id = ? AND event = 'trace'`).all(out.leadId) as Array<{ detail: string }>;
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toContain('taskId=task-9');
    expect(audit[0].detail).toContain('url=https://x/1');
    d.close();
  });
});

describe('分析域工具（v13.2，纯 SQL 只读）', () => {
  function withAnalytics() {
    const deps = makeDeps();
    const { tools, openDb } = createTools(deps);
    registerDomainTools(tools, deps);
    registerAnalyticsTools(tools, openDb);
    return tools;
  }

  beforeAll(() => {
    // 种子数据：清空后重建（隔离前面冒烟用例的写入），评论线索 3 平台 6 条（2 条已导入），CRM 线索 5 条
    const d = new DatabaseSync(dbPath);
    d.exec(`DELETE FROM leads; DELETE FROM comment_leads;`);
    const now = new Date().toISOString();
    const cl = (id: string, platform: string, score: number, stage: string) =>
      d.prepare(`INSERT INTO comment_leads (id, platform, source_type, author_name, author_key, dedup_key, comment_text,
        intent_score, stage, first_seen_at, last_seen_at, created_at, updated_at)
        VALUES (?, ?, 'public', ?, ?, ?, '想买', ?, ?, ?, ?, ?, ?)`)
        .run(id, platform, `作者${id}`, `k-${id}`, `k-${id}`, score, stage, now, now, now, now);
    cl('a1', 'PublicDouyin', 90, 'Imported');
    cl('a2', 'PublicDouyin', 70, 'New');
    cl('a3', 'PublicXhs', 60, 'Contacted');
    cl('a4', 'PublicXhs', 50, 'New');
    cl('a5', 'PublicKuaishou', 40, 'New');
    cl('a6', 'PublicKuaishou', 30, 'Discarded');
    const nowDate = now.slice(0, 10);
    const ld = (id: string, status: string, createdAt: string) =>
      d.prepare(`INSERT INTO leads (id, name, source, status, created_at, updated_at) VALUES (?, ?, '测试', ?, ?, ?)`)
        .run(id, `客户${id}`, status, createdAt, createdAt);
    ld('l1', 'Valid', `${nowDate}T01:00:00.000Z`);
    ld('l2', 'Appointed', `${nowDate}T02:00:00.000Z`);
    ld('l3', 'Converted', `${nowDate}T03:00:00.000Z`);
    ld('l4', 'Invalid', `${nowDate}T04:00:00.000Z`);
    ld('l5', 'Following', '2020-01-01T00:00:00.000Z'); // 非近期，trend 不计
    d.close();
  });

  it('工具面 37 → 40（funnel/trend/platform）', () => {
    expect(withAnalytics().size).toBe(40); // 37 域全量（db 17 + 调度 4 + 采集 16（含 zhike_trace））+ 3 分析
  });

  it('zhike_analytics_funnel：阶段漏斗 + 转化率', () => {
    const out = withAnalytics().get('zhike_analytics_funnel')!.run({}) as {
      commentStages: Record<string, number>;
      leadStatuses: Record<string, number>;
      rates: { commentToLead: number; leadConvert: number };
    };
    expect(out.commentStages.Imported).toBe(1);
    expect(out.commentStages.New).toBe(3);
    expect(out.commentStages.Discarded).toBe(1);
    expect(out.leadStatuses.Converted).toBe(1);
    expect(out.rates.commentToLead).toBeCloseTo(1 / 6, 3);
    expect(out.rates.leadConvert).toBeCloseTo(1 / 5, 3);
  });

  it('zhike_analytics_trend：按天聚合 + days clamp', () => {
    const tools = withAnalytics();
    const out = tools.get('zhike_analytics_trend')!.run({ days: 7 }) as {
      days: number;
      series: { date: string; leadsNew: number; commentsNew: number }[];
    };
    expect(out.days).toBe(7);
    const today = new Date().toISOString().slice(0, 10);
    const row = out.series.find((x) => x.date === today);
    expect(row?.leadsNew).toBe(4);
    expect(row?.commentsNew).toBe(6);
    // clamp：>90 → 90；负数 → 1；缺省/0 → 默认 7
    expect((tools.get('zhike_analytics_trend')!.run({ days: 999 }) as { days: number }).days).toBe(90);
    expect((tools.get('zhike_analytics_trend')!.run({ days: -5 }) as { days: number }).days).toBe(1);
    expect((tools.get('zhike_analytics_trend')!.run({}) as { days: number }).days).toBe(7);
  });

  it('zhike_analytics_platform：按平台聚合 + 平均意向分 + 导入数', () => {
    const out = withAnalytics().get('zhike_analytics_platform')!.run({}) as {
      platforms: { platform: string; total: number; imported: number; avgIntentScore: number }[];
    };
    const dy = out.platforms.find((p) => p.platform === 'PublicDouyin')!;
    expect(dy.total).toBe(2);
    expect(dy.imported).toBe(1);
    expect(dy.avgIntentScore).toBe(80); // (90+70)/2
    expect(out.platforms).toHaveLength(3);
  });
});

describe('导出域工具（v13.3，CSV 落盘）', () => {
  it('csvField：RFC 4180 编码', () => {
    expect(csvField('普通')).toBe('普通');
    expect(csvField('含,逗号')).toBe('"含,逗号"');
    expect(csvField('含"引号')).toBe('"含""引号"');
    expect(csvField('含\n换行')).toBe('"含\n换行"');
    expect(csvField(null)).toBe('');
    expect(csvField(undefined)).toBe('');
  });

  it('buildLeadsCsv：表头 + 未合并线索 + 特殊字符引号包裹', () => {
    const d = new DatabaseSync(dbPath);
    // 特殊字符行：demand 含逗号与引号 → 编码后应被引号包裹并转义
    d.prepare(`INSERT INTO leads (id, name, source, demand, created_at, updated_at)
      VALUES ('csvx', '客,户', '测试', '要"双引号",还要逗号', '2020-02-02T00:00:00.000Z', '2020-02-02T00:00:00.000Z')`).run();
    const { csv, count } = buildLeadsCsv(d);
    d.close();
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toBe(LEADS_CSV_COLUMNS.map(csvField).join(','));
    expect(count).toBeGreaterThanOrEqual(1);
    expect(lines.length).toBe(count + 1);
    expect(csv).toContain('"客,户"');
    expect(csv).toContain('"要""双引号"",还要逗号"'); // 两个引号各转义为 ""
  });

  it('zhike_export_leads_csv：落盘 exportDir + BOM + 返回路径', () => {
    const deps = makeDeps();
    deps.exportDir = path.join(tmpDir, 'exports');
    const { tools, openDb } = createTools(deps);
    registerExportTools(tools, openDb, deps);
    const out = tools.get('zhike_export_leads_csv')!.run({}) as { file: string; count: number; bytes: number };
    expect(out.count).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(out.file)).toBe(true);
    const raw = fs.readFileSync(out.file, 'utf8');
    expect(raw.charCodeAt(0)).toBe(0xfeff); // BOM
    expect(fs.statSync(out.file).size).toBe(out.bytes);
    // 自定义 outPath 生效
    const custom = path.join(tmpDir, 'custom.csv');
    const out2 = tools.get('zhike_export_leads_csv')!.run({ outPath: custom }) as { file: string };
    expect(out2.file).toBe(custom);
  });

  it('zhike_daily_report：days clamp + Markdown 全文 + 落盘 exports/reports/<日期>.md（v15.1 dataset 口径）', () => {
    const deps = makeDeps();
    deps.exportDir = path.join(tmpDir, 'exports');
    const { tools, openDb } = createTools(deps);
    registerExportTools(tools, openDb, deps);
    // 造窗口内采集数据（capture_tasks + dataset——v15.1 日报采集段口径）
    const d = openDb();
    const nowIso = new Date().toISOString();
    d.prepare(`INSERT INTO capture_rules (id, name, version, rule_json, created_at, updated_at)
      VALUES ('rule-daily-t', '日报测试规则', 1, '{}', ?, ?)`)
      .run(nowIso, nowIso);
    d.prepare(`INSERT INTO capture_tasks (id, rule_id, status, total, done, failed, collected, skipped, created_at)
      VALUES ('task-daily-t', 'rule-daily-t', 'Done', 1, 1, 0, 5, 2, ?)`)
      .run(nowIso);
    const ins = d.prepare(`INSERT INTO dataset (id, task_id, rule_id, url, record_json, dedup_key, captured_at)
      VALUES (?, 'task-daily-t', 'rule-daily-t', 'https://daily.example.com/p1', '{}', ?, ?)`);
    ins.run('ds-daily-1', 'daily-k1', nowIso);
    ins.run('ds-daily-2', 'daily-k2', nowIso);
    ins.run('ds-daily-3', 'daily-k3', nowIso);
    const out = tools.get('zhike_daily_report')!.run({ days: 7 }) as { file: string; dateKey: string; days: number; markdown: string };
    expect(out.days).toBe(7);
    expect(out.markdown).toContain('# 智客日报 · ');
    expect(out.markdown).toContain('采集任务：1 个');
    expect(out.markdown).toContain('入库记录：3 条');
    expect(out.markdown).toContain('去重跳过：2 条');
    expect(out.markdown).toContain('日报测试规则 3');
    expect(fs.existsSync(out.file)).toBe(true);
    expect(path.basename(out.file)).toBe(`${out.dateKey}.md`);
    expect(fs.readFileSync(out.file, 'utf8')).toBe(out.markdown);
    // clamp：999 → 30；非法/缺省 → 1
    expect((tools.get('zhike_daily_report')!.run({ days: 999 }) as { days: number }).days).toBe(30);
    expect((tools.get('zhike_daily_report')!.run({}) as { days: number }).days).toBe(1);
  });
});

describe('HTTP 层（JSON-RPC over HTTP，随机端口）', () => {
  it('initialize / tools/list / tools/call / 未知工具 / 通知 204 / GET /health', async () => {
    const deps = makeDeps();
    const server = createMcpHttpServer(deps);
    const port = await server.start();
    const base = `http://127.0.0.1:${port}`;

    const post = async (msg: unknown): Promise<{ status: number; body: unknown }> => {
      const res = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };

    // initialize
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
    expect((init.body as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe('zhike-dtc');

    // tools/list（域 37 + 分析 3 + 导出 2（CSV+日报）→ 42）
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect((list.body as { result: { tools: unknown[] } }).result.tools).toHaveLength(42);

    // tools/call 正常
    const call = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'zhike_schedule_toggle', arguments: { id: 's1', enabled: false } } });
    const callBody = call.body as { result: { content: { text: string }[] } };
    expect(JSON.parse(callBody.result.content[0].text)).toEqual({ id: 'sched-1', enabled: false });

    // tools/call 业务错误 → isError 结果（非 JSON-RPC error）
    const bad = await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'zhike_get_lead', arguments: {} } });
    expect((bad.body as { result: { isError: boolean } }).result.isError).toBe(true);

    // 未知工具 → JSON-RPC error -32602
    const unknown = await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } });
    expect((unknown.body as { error: { code: number } }).error.code).toBe(-32602);

    // 通知 → 204 无响应体
    const notif = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notif.status).toBe(204);
    expect(notif.body).toBeNull();

    // GET /health
    const health = await fetch(`${base}/health`);
    const hb = (await health.json()) as { ok: boolean; port: number };
    expect(hb.ok).toBe(true);
    expect(hb.port).toBe(port);

    server.stop();
  });
});

/* ---------------- v17.1 · Contract v1：形状统一（RED→GREEN） ---------------- */

describe('v17.1 接口形状统一（Contract v1）', () => {
  /**
   * 背景：E2E P6/P8——列表类工具 HTTP 侧返回裸数组、stdio 侧返回 {count,xxx}，
   * Agent 无法用统一解析逻辑。统一后所有列表工具必须暴露 items + count。
   * 旧字段名（leads/rules/tasks/records/...）保留一个版本兼容，不在此断言破坏。
   */
  it('列表工具统一返回 {items, count}（域委托层）', () => {
    const deps = makeDeps();
    const { tools } = createTools(makeBaseDeps());
    registerDomainTools(tools, deps);

    for (const name of ['zhike_schedule_list', 'zhike_rule_list', 'zhike_task_list']) {
      const out = tools.get(name)!.run({}) as { items?: unknown[]; count?: number };
      expect(Array.isArray(out.items), `${name} 必须返回 items 数组`).toBe(true);
      expect(out.count, `${name} 的 count 必须等于 items.length`).toBe(out.items!.length);
    }
  });

  it('db 域列表工具同样暴露 items（与旧字段并存）', () => {
    const { tools } = createTools(makeBaseDeps());
    for (const [name, legacy] of [
      ['zhike_list_leads', 'leads'],
      ['zhike_list_comment_leads', 'commentLeads'],
      ['zhike_list_b2b_companies', 'companies'],
      ['zhike_list_comment_captures', 'records'],
    ] as const) {
      const out = tools.get(name)!.run({}) as Record<string, unknown>;
      expect(Array.isArray(out.items), `${name} 必须返回 items 数组`).toBe(true);
      expect(out.count).toBe((out.items as unknown[]).length);
      expect(out[legacy], `${name} 旧字段 ${legacy} 兼容保留一版`).toBeDefined();
    }
  });

  it('zhike_schedule_set 接受平铺入参（兼容旧 {input} 包装）', () => {
    const deps = makeDeps();
    const { tools } = createTools(makeBaseDeps());
    registerDomainTools(tools, deps);

    // 新形状：平铺——这是契约推荐的唯一写法
    tools.get('zhike_schedule_set')!.run({ name: '日采', cronExpr: '0 9 * * *', kind: 'rpa-capture' });
    expect(deps.calls['scheduler.set']).toEqual([{ name: '日采', cronExpr: '0 9 * * *', kind: 'rpa-capture' }]);

    // 旧形状：{input:{...}}——兼容一个版本，v18 移除
    tools.get('zhike_schedule_set')!.run({ input: { name: '周采', cronExpr: '0 10 * * 1' } });
    expect(deps.calls['scheduler.set']).toEqual([{ name: '周采', cronExpr: '0 10 * * 1' }]);
  });
});
