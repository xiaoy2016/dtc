/**
 * 客户端内嵌 MCP 工具面回归测试（v13.1-G3 门禁补全）
 *
 * 被测：client/services/mcp-http/tools.ts（工具注册表）+ server.ts（HTTP JSON-RPC）。
 * 目的：锁住工具面契约 ——
 *   ① 工具数量与命名稳定（Agent 侧 skill/references 依赖）；
 *   ② 域工具（rpa 复核/YouTube API、调度、工作流）正确委托注入的 service 层、参数校验正确；
 *   ③ 域未注入时给可读错误（不静默）；
 *   ④ HTTP 层：initialize/tools/list/tools/call/未知工具/通知 204/健康探测。
 * db 工具 SQL 语义由 mcp-fulltest 用例锁定，这里只做冒烟往返。
 * 注：采集执行/截图/OCR/账号浏览器域工具已随 Playwright 通道删除（2026-12 做减法），
 *    本测试按域前缀断言其不再出现在工具面。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

import { getDb, getDbPath } from '../../client/services/db/connection';
// 迁移注册链：v9/v10（comment-rpa/db）、v11（schedule-db）、v12（run-db）在各域模块加载时注册——
// 只导 connection 只会跑到 v8；真实库需要全量迁移
import '../../client/services/comment-rpa/db';
import '../../client/services/comment-rpa/schedule-db';
import '../../client/services/workflow/run-db';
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
    rpa: {
      reviewApprove: spy('rpa.reviewApprove', { ok: true, updated: 1, skipped: 0 }),
      reviewIgnore: spy('rpa.reviewIgnore', { ok: true, updated: 0, skipped: 1 }),
      youtubeApiCollect: spy('rpa.youtubeApiCollect', { runId: 'run-yt', status: 'Done' }),
      youtubeApiKeySet: spy('rpa.youtubeApiKeySet', { stored: true }),
      youtubeApiHasKey: spy('rpa.youtubeApiHasKey', false),
    },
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
    },
    workflow: {
      list: spy('workflow.list', [{ id: 'social_comment_leads', name: '社媒评论获客' }]),
      get: spy('workflow.get', { id: 'social_comment_leads', steps: [] }),
      run: spy('workflow.run', { success: true, task_id: 'wfrun-1', workflow_id: 'social_comment_leads', status: 'running' }),
      status: spy('workflow.status', { run: { id: 'wfrun-1', status: 'running' }, steps: [] }),
      results: spy('workflow.results', { task_id: 'wfrun-1', status: 'done', result: {} }),
      resume: spy('workflow.resume', { success: true, task_id: 'wfrun-1', status: 'running' }),
      cancel: spy('workflow.cancel', { success: true, task_id: 'wfrun-1', status: 'cancelling' }),
    },
  };
}

/** 域未注入时的纯 db 工具面 */
function makeBaseDeps(): McpHttpDeps {
  return { dbPath, appInfo: { version: 'test' } };
}

describe('工具面数量与命名（契约锁定）', () => {
  it('仅 db 层：14 个工具（12 db + health + app_info）', () => {
    const { tools } = createTools(makeBaseDeps());
    expect(tools.size).toBe(14);
    expect(tools.has('zhike_stats')).toBe(true);
    expect(tools.has('zhike_health')).toBe(true);
    expect(tools.has('zhike_rpa_approve')).toBe(false);
  });

  it('域依赖注入后：41 个工具（+2 rpa 复核 +2 YouTube API +4 调度 +12 采集 +7 工作流；日报在导出域）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    expect(tools.size).toBe(41);
    for (const n of ['zhike_rpa_approve', 'zhike_rpa_ignore',
      'zhike_youtube_api_key_set', 'zhike_youtube_api_collect',
      'zhike_schedule_list', 'zhike_schedule_set', 'zhike_schedule_toggle', 'zhike_schedule_run_now',
      'zhike_ext_status', 'zhike_ext_token', 'zhike_ext_snapshot',
      'zhike_rule_set', 'zhike_rule_list', 'zhike_ext_task_run',
      'zhike_task_status', 'zhike_task_list', 'zhike_task_retry', 'zhike_task_pause',
      'zhike_dataset_list', 'zhike_dataset_export',
      'workflow_list', 'workflow_get', 'workflow_run', 'workflow_status', 'workflow_get_results',
      'workflow_resume', 'workflow_cancel']) {
      expect(tools.has(n)).toBe(true);
    }
    // 已删域不再出现在工具面（Playwright 执行/账号浏览器/OCR/截图做减法）：按域前缀断言
    const rpaTools = [...tools.keys()].filter((n) => n.startsWith('zhike_rpa_'));
    expect(rpaTools.sort()).toEqual(['zhike_rpa_approve', 'zhike_rpa_ignore']);
    for (const n of [...tools.keys()]) {
      expect(n.startsWith('zhike_ocr_')).toBe(false);
      expect(n.startsWith('zhike_accounts_')).toBe(false);
      expect(n.startsWith('zhike_screenshot')).toBe(false);
    }
  });

  it('所有工具 def 三要素齐全（name/description/inputSchema.type=object）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    for (const t of tools.values()) {
      expect(t.def.name).toMatch(/^(zhike_|workflow_)/);
      expect(t.def.description.length).toBeGreaterThan(5);
      expect(t.def.inputSchema.type).toBe('object');
    }
  });
});

describe('域工具委托注入层（零逻辑重复）', () => {
  it('zhike_rpa_approve / zhike_rpa_ignore：透传 ids 批量', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    tools.get('zhike_rpa_approve')!.run({ ids: ['c1', 'c2'] });
    tools.get('zhike_rpa_ignore')!.run({ ids: ['c3'] });
    expect(deps.calls['rpa.reviewApprove']).toEqual([['c1', 'c2']]);
    expect(deps.calls['rpa.reviewIgnore']).toEqual([['c3']]);
  });

  it('workflow_run：透传 workflow_id/parameters/triggered_by（默认 mcp）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    const out = tools.get('workflow_run')!.run({ workflow_id: 'social_comment_leads', parameters: { targets: [] } }) as { success: boolean; task_id: string };
    expect(out.success).toBe(true);
    expect(deps.calls['workflow.run']).toEqual(['social_comment_leads', { targets: [] }, 'mcp']);
  });

  it('workflow_run：缺 workflow_id 直接抛错；workflow_get/status/get_results 缺 id 抛错', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    expect(() => tools.get('workflow_run')!.run({})).toThrow('workflow_id');
    expect(() => tools.get('workflow_get')!.run({})).toThrow('workflow_id');
    expect(() => tools.get('workflow_status')!.run({})).toThrow('task_id');
    expect(() => tools.get('workflow_get_results')!.run({})).toThrow('task_id');
  });

  it('workflow_list / status / results：委托注入层', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    const listed = tools.get('workflow_list')!.run({}) as Array<{ id: string }>;
    expect(listed[0].id).toBe('social_comment_leads');
    tools.get('workflow_status')!.run({ task_id: 'wfrun-1' });
    tools.get('workflow_get_results')!.run({ task_id: 'wfrun-1' });
    expect(deps.calls['workflow.status']).toEqual(['wfrun-1']);
    expect(deps.calls['workflow.results']).toEqual(['wfrun-1']);
  });

  it('workflow_resume / workflow_cancel：透传 task_id（A-1-5c/A-1-6；缺 id 抛错）', () => {
    const deps = makeDeps();
    const { tools } = createTools(deps);
    registerDomainTools(tools, deps);
    const resumed = tools.get('workflow_resume')!.run({ task_id: 'wfrun-1' }) as { success: boolean };
    expect(resumed.success).toBe(true);
    expect(deps.calls['workflow.resume']).toEqual(['wfrun-1']);
    const cancelled = tools.get('workflow_cancel')!.run({ task_id: 'wfrun-1' }) as { success: boolean };
    expect(cancelled.success).toBe(true);
    expect(deps.calls['workflow.cancel']).toEqual(['wfrun-1']);
    expect(() => tools.get('workflow_resume')!.run({})).toThrow('task_id');
    expect(() => tools.get('workflow_cancel')!.run({})).toThrow('task_id');
  });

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

  it('工具面 41 → 44（funnel/trend/platform）', () => {
    expect(withAnalytics().size).toBe(44); // 41 域全量（含采集域 12 + workflow_resume/cancel）+ 3 分析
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

  it('zhike_daily_report：days clamp + Markdown 全文 + 落盘 exports/reports/<日期>.md（v14.1.2）', () => {
    const deps = makeDeps();
    deps.exportDir = path.join(tmpDir, 'exports');
    const { tools, openDb } = createTools(deps);
    registerExportTools(tools, openDb, deps);
    // 造一条窗口内采集数据（真实 comment_capture 表——完整必填列）
    const d = openDb();
    d.prepare(`INSERT INTO comment_capture
        (id, run_id, platform, source_url, author_name, comment_text, captured_at, script_version, grade, review_status)
      VALUES ('r1', 'run-daily', 'PublicDouyin', 'https://x/v/1', '作者A', '怎么买', ?, '1.1.0', 'high', 'approved')`)
      .run(new Date().toISOString());
    const out = tools.get('zhike_daily_report')!.run({ days: 7 }) as { file: string; dateKey: string; days: number; markdown: string };
    expect(out.days).toBe(7);
    expect(out.markdown).toContain('# 智客日报 · ');
    expect(out.markdown).toContain('捕获评论：1 条');
    expect(out.markdown).toContain('PublicDouyin 1');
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

    // tools/list（域 41 + 分析 3 + 导出 2（CSV+日报）→ 46）
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect((list.body as { result: { tools: unknown[] } }).result.tools).toHaveLength(46);

    // tools/call 正常
    const call = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'zhike_rpa_approve', arguments: { ids: ['c1'] } } });
    const callBody = call.body as { result: { content: { text: string }[] } };
    expect(JSON.parse(callBody.result.content[0].text)).toEqual({ ok: true, updated: 1, skipped: 0 });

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
