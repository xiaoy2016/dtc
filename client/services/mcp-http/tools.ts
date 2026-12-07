/**
 * 智客 DTC · 内嵌 MCP 工具注册表（V11-T2/T3）
 *
 * 设计（工作流/v11/03 §1/§2）：
 * - db 工具（12 个）SQL 语义从 packages/mcp-server/server.mjs 移植，行为被两侧测试锁定：
 *   ① mcp-fulltest 43 用例（server.mjs 直连）② test/mcp/mcp-http.test.ts（本模块，fixture 库）
 * - 域工具（rpa/ocr/截图/账号/系统）调用与 IPC handler 同一 service 层（零逻辑重复）
 * - 依赖注入（McpHttpDeps）保证可在 vitest 中脱离 Electron 运行
 */
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildLeadsCsv } from './export-csv';
import { buildDailyReport, collectDailyReportData, localDateKey } from './report';
import { rpaAudit } from '../comment-rpa/db';
import { commentLeadUpsertBatch } from '../db/comment-leads';
import { parseFollowUpStrategy, stringifyFollowUpStrategy, updateStrategyStep } from '../../shared/followup-strategy';
import type { CommentLeadUpsertInput } from '../../shared/contract';

/* ------------------------------ 形状契约 ------------------------------ */

/**
 * v17.1 / Contract v1：列表类工具返回形状统一。
 *
 * 为什么需要这个 helper：历史上 HTTP 侧有的工具返回裸数组（rule_list/task_list），
 * 有的返回 {count, leads}，stdio 侧又是第三种 {count, rules, hint}。Agent 若要解析
 * 任意列表，就得为每种工具写一套分支——E2E P8 记录的正是这个试错成本。
 *
 * 统一口径：规范字段 `items`（数组）+ `count`（本页条数）；旧业务字段（leads/rules/
 * tasks/records/...）指向同一数组保留一个版本，避免已有 Agent 一次性失效。
 * v18 清理旧字段。设计依据见 docs/工作流/spec/v17.1-MCP接口契约.md §1.2/§1.3。
 */
function listShape<T>(items: T[], legacyKey: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { items, count: items.length, [legacyKey]: items, ...extra };
}

/* ------------------------------ 类型 ------------------------------ */

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpTool {
  def: McpToolDef;
  run(args: Record<string, unknown>): unknown;
}

export interface McpHttpDeps {
  /** ops.db 路径（客户端传入 app.getPath('userData')/ops.db；测试传 fixture） */
  dbPath: string;
  /** 应用信息注入（客户端传 electron app 实际值；测试可省略） */
  appInfo?: { version?: string; platform?: string; arch?: string; electron?: string; chrome?: string };
  /** 调度域依赖（v14.0 注入 scheduler 服务：list/set/toggle/run_now） */
  scheduler?: Record<string, (...args: unknown[]) => unknown>;
  /** 采集域依赖（B3 注入 collect facade：本地 Chrome 扩展通道 + 通用采集引擎） */
  collect?: Record<string, (...args: unknown[]) => unknown>;
  /** 导出目录（v13.3 注入 userData/exports；缺省 dbPath 同级 exports/） */
  exportDir?: string;
}

/* ------------------------------ 枚举与校验（与 server.mjs 一致） ------------------------------ */

const LEAD_STATUS = ['Following', 'Valid', 'Invalid', 'Appointed', 'Converted'];
const LEAD_GRADE = ['A', 'B', 'C'];
const COMMENT_STAGE = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];
const B2B_STATUS = ['New', 'Imported', 'Ignored'];

function assertEnum(name: string, value: unknown, allowed: string[]): void {
  if (value === undefined || value === null || value === '') return;
  if (!allowed.includes(value as string)) {
    throw new Error(`${name} 仅允许：${allowed.join(' / ')}`);
  }
}

function requireStr(args: Record<string, unknown>, name: string): string {
  const v = args?.[name];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`缺少必填参数 ${name}`);
  return v.trim();
}

function parseJson(raw: unknown, fallback: unknown): unknown {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw as string);
  } catch {
    return fallback;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function withTransaction(d: DatabaseSync, fn: () => unknown): unknown {
  d.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch { /* 已回滚则忽略 */ }
    throw err;
  }
}

/* ------------------------------ 行映射 ------------------------------ */

function mapLeadRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    source: r.source,
    grade: r.grade,
    demand: r.demand,
    budget: r.budget,
    status: r.status,
    nextFollowUp: r.next_follow_up,
    followUpCount: r.follow_up_count,
    followUpHistory: parseJson(r.follow_up_history, []),
    quality: parseJson(r.quality, { label: 'pending' }),
    mergedInto: r.merged_into || null,
    isCustomerCreated: Boolean(r.is_customer_created),
    initialScore: r.initial_score,
    suggestedReply: r.suggested_reply,
    followUpStrategy: parseFollowUpStrategy(r.follow_up_strategy),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const LEAD_COLS = `id, name, phone, source, grade, demand, budget, status,
  next_follow_up, follow_up_count, follow_up_history, quality, merged_into,
  is_customer_created, initial_score, suggested_reply, follow_up_strategy, created_at, updated_at`;

/** 注册分析域工具（v13.2）：纯 SQL 只读，与 stdio server.mjs 同语义（双侧测试锁定）。
 *  getDb：由 createTools 闭包提供（携带 deps.dbPath 与单例连接）。 */
export function registerAnalyticsTools(list: Map<string, McpTool>, getDb: () => DatabaseSync): void {
  const s = (desc: string, props: Record<string, unknown> = {}, required: string[] = []): McpToolDef['inputSchema'] => ({
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: 'string', description: v } : v]),
    ),
    ...(required.length ? { required } : {}),
  });
  const reg = (t: McpTool) => list.set(t.def.name, t);
  const COMMENT_STAGE_ORDER = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];
  const LEAD_STATUS_ORDER = ['Following', 'Valid', 'Appointed', 'Converted', 'Invalid'];
  const openDb = getDb;

  reg({
    def: {
      name: 'zhike_analytics_funnel',
      description: '获客漏斗分析：评论线索阶段分布（New→…→Imported/Discarded）、CRM 线索状态分布、评论→线索与线索→成交转化率',
      inputSchema: s('无参数'),
    },
    run() {
      const d = openDb();
      const stageRows = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all() as { stage: string; c: number }[];
      const statusRows = d.prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`).all() as { status: string; c: number }[];
      const commentStages = Object.fromEntries(COMMENT_STAGE_ORDER.map((k) => [k, 0]));
      for (const r of stageRows) commentStages[r.stage] = r.c;
      const leadStatuses = Object.fromEntries(LEAD_STATUS_ORDER.map((k) => [k, 0]));
      for (const r of statusRows) leadStatuses[r.status] = r.c;
      const totalComments = Object.values(commentStages).reduce((a, b) => a + b, 0);
      const totalLeads = Object.values(leadStatuses).reduce((a, b) => a + b, 0);
      const imported = commentStages.Imported;
      const converted = leadStatuses.Converted;
      const round = (n: number) => Math.round(n * 1000) / 1000;
      return {
        commentStages,
        leadStatuses,
        rates: {
          commentToLead: totalComments ? round(imported / totalComments) : 0,
          leadConvert: totalLeads ? round(converted / totalLeads) : 0,
        },
      };
    },
  });

  reg({
    def: {
      name: 'zhike_analytics_trend',
      description: '新增趋势：近 N 天（1~90，默认 7）按天聚合新增 CRM 线索与评论线索数',
      inputSchema: s('', { days: { type: 'number', description: '回看天数，默认 7，最大 90' } }),
    },
    run(args) {
      const daysRaw = Number((args as { days?: number }).days) || 7;
      const days = Math.max(1, Math.min(90, Math.round(daysRaw)));
      const d = openDb();
      // 空日期补零骨架：与库内时间戳同为 UTC 口径（created_at/first_seen_at 存 toISOString，
      // SQL date('now') 也是 UTC）——骨架用 UTC 切片保证对齐（本地时区日报另有 report.ts 口径）
      const series: { date: string; leadsNew: number; commentsNew: number }[] = [];
      for (let i = days - 1; i >= 0; i--) {
        const dt = new Date(Date.now() - i * 86_400_000);
        series.push({ date: dt.toISOString().slice(0, 10), leadsNew: 0, commentsNew: 0 });
      }
      const idx = new Map(series.map((r, i) => [r.date, i]));
      const leadRows = d.prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c FROM leads
         WHERE created_at >= date('now', ?) GROUP BY day`,
      ).all(`-${days} days`) as { day: string; c: number }[];
      for (const r of leadRows) { const i = idx.get(r.day); if (i !== undefined) series[i].leadsNew = r.c; }
      const commentRows = d.prepare(
        `SELECT substr(first_seen_at, 1, 10) AS day, COUNT(*) AS c FROM comment_leads
         WHERE first_seen_at >= date('now', ?) GROUP BY day`,
      ).all(`-${days} days`) as { day: string; c: number }[];
      for (const r of commentRows) { const i = idx.get(r.day); if (i !== undefined) series[i].commentsNew = r.c; }
      return listShape(series, 'series', { days });
    },
  });

  reg({
    def: {
      name: 'zhike_analytics_platform',
      description: '平台分布：评论线索按平台聚合（总数/已导入数/平均意向分），按总数降序',
      inputSchema: s('无参数'),
    },
    run() {
      const d = openDb();
      const rows = d.prepare(
        `SELECT platform, COUNT(*) AS total, SUM(CASE WHEN stage = 'Imported' THEN 1 ELSE 0 END) AS imported,
           ROUND(AVG(intent_score), 1) AS avgIntentScore
         FROM comment_leads GROUP BY platform ORDER BY total DESC`,
      ).all() as { platform: string; total: number; imported: number; avgIntentScore: number }[];
      return listShape(rows, 'platforms');
    },
  });
}

/** 注册导出域工具（v13.3）：CSV 落盘到 exportDir（客户端 userData/exports；缺省 dbPath 同级 exports/） */
export function registerExportTools(list: Map<string, McpTool>, getDb: () => DatabaseSync, deps: McpHttpDeps): void {
  const s = (desc: string, props: Record<string, unknown> = {}, required: string[] = []): McpToolDef['inputSchema'] => ({
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: 'string', description: v } : v]),
    ),
    ...(required.length ? { required } : {}),
  });
  const reg = (t: McpTool) => list.set(t.def.name, t);

  reg({
    def: {
      name: 'zhike_export_leads_csv',
      description: '导出全部未合并 CRM 线索为 CSV（UTF-8，RFC 4180），返回文件路径与条数；本地 Agent 可直接读取该文件',
      inputSchema: s('', { outPath: '输出路径（可选，默认 exportDir/leads-<时间戳>.csv）' }),
    },
    run(args) {
      const d = getDb();
      const { csv, count } = buildLeadsCsv(d);
      const dir = deps.exportDir ?? path.join(path.dirname(deps.dbPath), 'exports');
      fs.mkdirSync(dir, { recursive: true });
      const file = (args as { outPath?: string }).outPath || path.join(dir, `leads-${Date.now()}.csv`);
      fs.writeFileSync(file, '\ufeff' + csv, 'utf8'); // BOM：Excel 直开中文不乱码
      return { file, count, bytes: fs.statSync(file).size };
    },
  });

  // 日报（v14.1.2）：聚合窗口数据 → Markdown 返回全文 + 落盘 exports/reports/YYYY-MM-DD.md
  reg({
    def: {
      name: 'zhike_daily_report',
      description: '生成获客日报（Markdown）：窗口内采集数/复核通过率/意向分级/平台分布/新增线索/成交；返回全文并落盘 exports/reports/<日期>.md',
      inputSchema: s('', { days: { type: 'number', description: '回看天数 1~30，默认 1（当天）' } }),
    },
    run(args) {
      const daysRaw = Number((args as { days?: number }).days) || 1;
      const days = Math.max(1, Math.min(30, Math.round(daysRaw)));
      const data = collectDailyReportData(getDb(), days, Date.now());
      const md = buildDailyReport(data);
      const dir = path.join(deps.exportDir ?? path.dirname(deps.dbPath), 'reports');
      fs.mkdirSync(dir, { recursive: true });
      // 同日重生成覆盖（当天口径幂等，文件名即日期键）
      const file = path.join(dir, `${data.dateKey}.md`);
      fs.writeFileSync(file, md, 'utf8');
      return { file, dateKey: data.dateKey, days, markdown: md };
    },
  });
}

/* ------------------------------ 工具注册表 ------------------------------ */

export function createTools(deps: McpHttpDeps): { tools: Map<string, McpTool>; startedAt: number; openDb: () => DatabaseSync } {
  let db: DatabaseSync | null = null;
  let dbOk = false;
  const startedAt = Date.now();

  function openDb(): DatabaseSync {
    if (db) return db;
    if (!fs.existsSync(deps.dbPath)) {
      throw new Error(`ops.db 不存在：${deps.dbPath}（请确认客户端数据目录）`);
    }
    db = new DatabaseSync(deps.dbPath);
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = ON');
    dbOk = true;
    return db;
  }

  const s = (desc: string, props: Record<string, unknown> = {}, required: string[] = []): McpToolDef['inputSchema'] => ({
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: 'string', description: v } : v]),
    ),
    ...(required.length ? { required } : {}),
  });

  const list = new Map<string, McpTool>();
  const reg = (t: McpTool) => list.set(t.def.name, t);

  /* ---------- 统计 ---------- */
  reg({
    def: {
      name: 'zhike_stats',
      description: '智客线索域统计概览：CRM 线索按状态/分级计数、评论线索按阶段计数、B2B 企业按状态计数、近 7 日新增',
      inputSchema: s('无参数'),
    },
    run() {
      const d = openDb();
      const leadStatus = d
        .prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`)
        .all() as { status: string; c: number }[];
      const leadGrade = d
        .prepare(`SELECT grade, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY grade`)
        .all() as { grade: string; c: number }[];
      const commentStage = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all() as { stage: string; c: number }[];
      const b2bStatus = d.prepare(`SELECT status, COUNT(*) AS c FROM b2b_companies GROUP BY status`).all() as { status: string; c: number }[];
      const recent = d
        .prepare(`SELECT COUNT(*) AS c FROM leads WHERE created_at >= datetime('now', '-7 days')`)
        .get() as { c: number } | undefined;
      return {
        dbPath: deps.dbPath,
        leads: {
          total: leadStatus.reduce((acc, x) => acc + x.c, 0),
          byStatus: Object.fromEntries(leadStatus.map((x) => [x.status, x.c])),
          byGrade: Object.fromEntries(leadGrade.map((x) => [x.grade, x.c])),
          last7DaysNew: recent?.c ?? 0,
        },
        commentLeads: {
          total: commentStage.reduce((acc, x) => acc + x.c, 0),
          byStage: Object.fromEntries(commentStage.map((x) => [x.stage, x.c])),
        },
        b2bCompanies: {
          total: b2bStatus.reduce((acc, x) => acc + x.c, 0),
          byStatus: Object.fromEntries(b2bStatus.map((x) => [x.status, x.c])),
        },
      };
    },
  });

  /* ---------- CRM 线索 ---------- */
  reg({
    def: {
      name: 'zhike_list_leads',
      description: '查询智客 CRM 线索池（leads 表），支持按状态/分级/关键词筛选',
      inputSchema: s('', {
        status: { type: 'string', enum: LEAD_STATUS, description: '线索状态' },
        grade: { type: 'string', enum: LEAD_GRADE, description: '线索分级' },
        keyword: '关键词（匹配名称/手机号/需求）',
        limit: { type: 'number', description: '返回条数上限，默认 20，最大 200' },
      }),
    },
    run(args) {
      const { status, grade, keyword, limit = 20 } = args as { status?: string; grade?: string; keyword?: string; limit?: number };
      assertEnum('status', status, LEAD_STATUS);
      assertEnum('grade', grade, LEAD_GRADE);
      const clauses = [`(merged_into IS NULL OR merged_into = '')`];
      const params: Array<string | number | null> = [];
      if (status) { clauses.push('status = ?'); params.push(status); }
      if (grade) { clauses.push('grade = ?'); params.push(grade); }
      if (keyword) {
        clauses.push('(name LIKE ? OR phone LIKE ? OR demand LIKE ?)');
        params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
      }
      const rows = openDb()
        .prepare(`SELECT ${LEAD_COLS} FROM leads WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, Math.min(Number(limit) || 20, 200)) as Record<string, unknown>[];
      return listShape(rows.map(mapLeadRow), 'leads');
    },
  });

  reg({
    def: {
      name: 'zhike_get_lead',
      description: '获取单个线索详情，含跟进记录与关联的评论线索',
      inputSchema: s('', { id: '线索 id' }, ['id']),
    },
    run(args) {
      const id = requireStr(args, 'id');
      const d = openDb();
      const row = d.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`线索 ${id} 不存在`);
      const followups = d
        .prepare(`SELECT id, note, next_at AS nextAt, done, created_at AS createdAt FROM lead_followups WHERE lead_id = ? ORDER BY created_at DESC`)
        .all(id);
      const commentRefs = d
        .prepare(`SELECT id, platform, author_name, stage FROM comment_leads WHERE imported_lead_id = ?`)
        .all(id);
      return { lead: mapLeadRow(row), followups, commentRefs };
    },
  });

  reg({
    def: {
      name: 'zhike_create_lead',
      description: '向智客线索池新增一条线索（手机号重复时软去重不建档）。name 与 source 必填；可选 sourceTaskId/sourceDatasetId/sourceUrl 记录来源并写入溯源审计',
      inputSchema: s('', {
        name: '客户名称',
        phone: '手机号',
        source: '线索来源（如 小红书 / 抖音 / B2B-招标 等）',
        grade: { type: 'string', enum: LEAD_GRADE, description: '分级，默认 B' },
        demand: '需求描述',
        budget: { type: 'number', description: '预算' },
        status: { type: 'string', enum: LEAD_STATUS, description: '状态，默认 Valid' },
        suggestedReply: '建议话术',
        initialScore: { type: 'number', description: '初始评分' },
        nextFollowUp: '下次跟进时间（文本/ISO；A-4-2：此前运行时支持但 schema 未声明，Agent 无法发现）',
        sourceTaskId: '来源采集任务 id（可选，溯源用）',
        sourceDatasetId: '来源采集记录 id（可选，溯源用）',
        sourceUrl: '来源内容 URL（可选，溯源用）',
      }, ['name', 'source']),
    },
    run(args) {
      const a = args as Record<string, string | number | undefined>;
      const name = requireStr(args, 'name');
      const source = requireStr(args, 'source');
      const phone = (a.phone ?? '').toString().trim();
      assertEnum('grade', a.grade, LEAD_GRADE);
      assertEnum('status', a.status, LEAD_STATUS);
      const d = openDb();
      if (phone) {
        const dup = d
          .prepare(`SELECT id, name, status FROM leads WHERE phone = ? AND (merged_into IS NULL OR merged_into = '') LIMIT 1`)
          .get(phone) as { id: string; name: string; status: string } | undefined;
        if (dup) {
          return { created: false, duplicateOf: dup, message: `已存在同手机号线索（${dup.name}），未重复建档` };
        }
      }
      const id = `mcp-${randomUUID()}`;
      const now = nowIso();
      d.prepare(
        `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
           next_follow_up, follow_up_count, follow_up_history, is_customer_created,
           initial_score, suggested_reply, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', 0, ?, ?, ?, ?)`
      ).run(
        id, name, phone, source,
        (a.grade as string) ?? 'B',
        (a.demand as string) ?? '',
        Number(a.budget) || 0,
        (a.status as string) ?? 'Valid',
        (a.nextFollowUp as string) ?? '',
        Number(a.initialScore) || 0,
        (a.suggestedReply as string) ?? '',
        now, now,
      );
      // 溯源留痕：sourceRef 三选一任意提供即写 trace 审计（zhike_trace 按 leadId 可查）
      const srcBits: string[] = [];
      if (a.sourceTaskId) srcBits.push(`taskId=${a.sourceTaskId}`);
      if (a.sourceDatasetId) srcBits.push(`datasetId=${a.sourceDatasetId}`);
      if (a.sourceUrl) srcBits.push(`url=${a.sourceUrl}`);
      if (srcBits.length > 0) {
        rpaAudit.append({
          id: `rpaudit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          runId: id,
          at: now,
          event: 'trace',
          platform: '-',
          scriptVersion: '-',
          detail: `MCP 直写 CRM 线索（来源 ${srcBits.join(' ')}）`,
        });
      }
      return { created: true, leadId: id };
    },
  });

  /* ---------- WorkBuddy 大脑/执行台分工（职责切分 v2026-12）：读原始 → 分析 → 写线索 ---------- */

  reg({
    def: {
      name: 'zhike_list_comment_captures',
      description: '读取原始采集评论（comment_capture，DTC 扩展/API 通道落库的原始数据，含历史打标）。WorkBuddy 分析前的数据源；过滤 grade/runId/keyword，按采集时间倒序',
      inputSchema: s('', {
        grade: { type: 'string', enum: ['high', 'medium', 'low', 'irrelevant'], description: '意向分级过滤（历史 RPA/API 通道打标；扩展通道为 irrelevant 缺省）' },
        runId: '采集批次 id（capture_run；可选）',
        keyword: '关键词（作者昵称/评论文本 LIKE；可选）',
        limit: { type: 'number', description: '返回条数上限，默认 100，最大 500' },
      }),
    },
    run(args) {
      const a = args as { grade?: unknown; runId?: unknown; keyword?: unknown; limit?: unknown };
      assertEnum('grade', a.grade, ['high', 'medium', 'low', 'irrelevant']);
      const limit = Math.max(1, Math.min(500, Math.round(Number(a.limit) || 100)));
      const d = openDb();
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (typeof a.grade === 'string' && a.grade) { clauses.push('grade = ?'); params.push(a.grade); }
      if (typeof a.runId === 'string' && a.runId.trim()) { clauses.push('run_id = ?'); params.push(a.runId.trim()); }
      if (typeof a.keyword === 'string' && a.keyword.trim()) {
        clauses.push('(author_name LIKE ? OR comment_text LIKE ?)');
        const kw = `%${a.keyword.trim()}%`;
        params.push(kw, kw);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = d.prepare(
        `SELECT id, run_id, platform, content_ref, source_url, author_name, comment_text,
           posted_at, likes, captured_at, script_version, score, grade, hit_reasons, review_status
         FROM comment_capture ${where} ORDER BY captured_at DESC LIMIT ?`
      ).all(...params, limit) as Array<Record<string, unknown>>;
      return listShape(rows.map((r) => ({
          id: r.id,
          runId: r.run_id,
          platform: r.platform,
          contentRef: r.content_ref ?? '',
          sourceUrl: r.source_url,
          authorName: r.author_name,
          commentText: r.comment_text,
          postedAt: r.posted_at ?? null,
          likes: Number(r.likes) || 0,
          capturedAt: r.captured_at,
          score: Number(r.score) || 0,
          grade: r.grade,
          hitReasons: r.hit_reasons ? String(r.hit_reasons).split('｜') : [],
          reviewStatus: r.review_status,
        })), 'records');
    },
  });

  reg({
    def: {
      name: 'zhike_write_comment_leads',
      description: 'WorkBuddy 分析原始评论后批量写入评论线索（comment_leads，同作者聚合 upsert）。入参 leads 每条 { platform, authorName, commentText, intentScore?, intentSignals?, summary?, suggestedReply?, contentRef?, datasetId?, analysisNote?, followUpStrategy? }，source 可选 { taskId, datasetId } 记录批次来源；followUpStrategy 为 v17.6 结构化跟进策略（与线索一并提交落库，导入 CRM 时自动搬运）；行级 datasetId 用于 trace 精确回填，写入即含分析轨迹与溯源审计',
      inputSchema: s('', {
        leads: {
          type: 'array',
          description: '评论线索数组，每条 { platform, authorName, commentText, intentScore?, intentSignals?, summary?, suggestedReply?, contentRef?, datasetId?, analysisNote?, followUpStrategy? }；followUpStrategy 结构见 zhike_update_comment_lead',
          items: { type: 'object' },
        },
        source: { type: 'object', description: '批次来源 { taskId?, datasetId? }（溯源审计用，可选）' },
      }, ['leads']),
    },
    run(args) {
      const a = args as { leads?: unknown; source?: { taskId?: unknown; datasetId?: unknown } };
      const rawLeads = a.leads;
      if (!Array.isArray(rawLeads) || rawLeads.length === 0) {
        throw new Error('缺少必填参数 leads（非空数组）');
      }
      if (rawLeads.length > 200) throw new Error('单批最多 200 条（拆批写入）');
      const now = nowIso();
      const srcBits: string[] = [];
      if (typeof a.source?.taskId === 'string' && a.source.taskId) srcBits.push(`taskId=${a.source.taskId}`);
      if (typeof a.source?.datasetId === 'string' && a.source.datasetId) srcBits.push(`datasetId=${a.source.datasetId}`);
      const items = rawLeads.map((raw, i) => {
        const it = raw as Record<string, unknown>;
        const platform = typeof it.platform === 'string' && it.platform.trim() ? it.platform.trim() : '';
        const authorName = typeof it.authorName === 'string' && it.authorName.trim() ? it.authorName.trim() : '';
        const commentText = typeof it.commentText === 'string' && it.commentText.trim() ? it.commentText.trim() : '';
        if (!platform || !authorName || !commentText) {
          throw new Error(`leads[${i}] 缺少必填字段 platform / authorName / commentText`);
        }
        const signals = Array.isArray(it.intentSignals) ? (it.intentSignals as unknown[]).map(String) : [];
        const note = typeof it.analysisNote === 'string' && it.analysisNote.trim() ? it.analysisNote.trim() : '';
        const score = Math.max(0, Math.min(100, Math.round(Number(it.intentScore) || 0)));
        const datasetId = typeof it.datasetId === 'string' && it.datasetId.trim() ? it.datasetId.trim() : null;
        return {
          platform,
          sourceType: 'public' as const,
          authorName,
          contentRef: typeof it.contentRef === 'string' ? it.contentRef : '',
          commentText,
          intentScore: score,
          intentSignals: signals,
          summary: typeof it.summary === 'string' ? it.summary : '',
          suggestedReply: typeof it.suggestedReply === 'string' ? it.suggestedReply : '',
          suggestedDm: typeof it.suggestedDm === 'string' ? it.suggestedDm : '',
          hook: typeof it.hook === 'string' ? it.hook : '',
          followUpStrategy: it.followUpStrategy as CommentLeadUpsertInput['followUpStrategy'],
          datasetId,
          logEntry: {
            at: now,
            action: 'analyze' as const,
            detail: `WorkBuddy 分析写入（MCP）｜评分 ${score}｜${signals.join('/') || '无信号'}`,
            ...(note ? { result: note } : {}),
          },
        };
      });
      const out = commentLeadUpsertBatch(items);
      // 溯源审计：每条涉及记录写 trace 事件（zhike_trace 按 leadId=评论线索 id 可查）
      for (const r of out.records) {
        rpaAudit.append({
          id: `rpaudit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${r.id.slice(-4)}`,
          runId: r.id,
          at: now,
          event: 'trace',
          platform: r.platform,
          scriptVersion: '-',
          detail: `WorkBuddy 分析写入评论线索（${srcBits.length ? `来源 ${srcBits.join(' ')}；` : ''}created=${out.created} updated=${out.updated}）`,
        });
      }
      return {
        created: out.created,
        updated: out.updated,
        records: out.records.map((r) => ({
          id: r.id, platform: r.platform, authorName: r.authorName,
          stage: r.stage, intentScore: r.intentScore, importedLeadId: r.importedLeadId,
        })),
      };
    },
  });

  reg({
    def: {
      name: 'zhike_update_lead',
      description: '更新线索字段（状态/分级/需求/预算/下次跟进时间等）',
      inputSchema: s('', {
        id: '线索 id',
        status: { type: 'string', enum: LEAD_STATUS, description: '线索状态' },
        grade: { type: 'string', enum: LEAD_GRADE, description: '分级' },
        name: '客户名称', phone: '手机号', demand: '需求描述',
        budget: { type: 'number', description: '预算' },
        nextFollowUp: '下次跟进时间（文本/ISO）',
        suggestedReply: '建议话术',
        initialScore: { type: 'number', description: '评分' },
      }, ['id']),
    },
    run(args) {
      const a = args as Record<string, string | number | undefined>;
      const id = requireStr(args, 'id');
      assertEnum('status', a.status, LEAD_STATUS);
      assertEnum('grade', a.grade, LEAD_GRADE);
      const d = openDb();
      if (!d.prepare(`SELECT id FROM leads WHERE id = ?`).get(id)) throw new Error(`线索 ${id} 不存在`);
      const sets: string[] = [];
      const params: Array<string | number | null> = [];
      const allow: Record<string, string> = {
        name: 'name', phone: 'phone', grade: 'grade', demand: 'demand', budget: 'budget',
        status: 'status', nextFollowUp: 'next_follow_up', suggestedReply: 'suggested_reply',
        initialScore: 'initial_score',
      };
      for (const [k, col] of Object.entries(allow)) {
        if (a[k] !== undefined) { sets.push(`${col} = ?`); params.push(a[k] ?? ''); }
      }
      if (sets.length === 0) throw new Error('未提供任何要更新的字段');
      sets.push(`updated_at = ?`);
      params.push(nowIso(), id);
      d.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      return { updated: true, leadId: id };
    },
  });

  reg({
    def: {
      name: 'zhike_add_followup',
      description: '为线索追加一条跟进记录（写 lead_followups 并同步 follow_up_history）',
      inputSchema: s('', {
        leadId: '线索 id',
        note: '跟进内容',
        nextAt: '下次跟进时间（可选）',
      }, ['leadId', 'note']),
    },
    run(args) {
      const a = args as { leadId?: string; note?: string; nextAt?: string };
      const leadId = requireStr(args, 'leadId');
      const note = requireStr(args, 'note');
      const d = openDb();
      const row = d.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).get(leadId) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`线索 ${leadId} 不存在`);
      const now = nowIso();
      const history = parseJson(row.follow_up_history, []) as { date: string; content: string; user: string; nextFollowUp?: string }[];
      history.push({
        date: now,
        content: note,
        user: 'workbuddy',
        ...(a.nextAt ? { nextFollowUp: String(a.nextAt) } : {}),
      });
      return withTransaction(d, () => {
        d.prepare(
          `INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at) VALUES (?, ?, ?, ?, 0, ?)`
        ).run(`mcp-${randomUUID()}`, leadId, note, a.nextAt ?? null, now);
        d.prepare(
          `UPDATE leads SET follow_up_count = follow_up_count + 1, follow_up_history = ?,
             next_follow_up = COALESCE(?, next_follow_up), updated_at = ? WHERE id = ?`
        ).run(JSON.stringify(history), a.nextAt ?? null, now, leadId);
        return { added: true, leadId, followUpCount: history.length };
      });
    },
  });

  reg({
    def: {
      name: 'zhike_update_strategy_step',
      description: 'v17.7 回填跟进策略某一步的执行状态（单步原子改写，operator=workbuddy）。leadId 与 commentLeadId 二选一；status=pending 时清空执行字段',
      inputSchema: s('', {
        leadId: 'CRM 线索 id（leads 表；与 commentLeadId 二选一）',
        commentLeadId: '评论线索 id（comment_leads 表；与 leadId 二选一）',
        stepIndex: { type: 'number', description: '步骤索引，从 0 起' },
        status: { type: 'string', enum: ['pending', 'done', 'skipped'], description: '执行状态' },
        result: '执行结果/实际话术/客户反馈（可选）',
        doneAt: '完成时间 ISO（可选，不填用当前时间）',
      }, ['stepIndex', 'status']),
    },
    run(args) {
      const a = args as {
        leadId?: string; commentLeadId?: string; stepIndex?: number;
        status?: 'pending' | 'done' | 'skipped'; result?: string; doneAt?: string;
      };
      const hasLead = typeof a.leadId === 'string' && a.leadId.trim() !== '';
      const hasComment = typeof a.commentLeadId === 'string' && a.commentLeadId.trim() !== '';
      if (hasLead === hasComment) throw new Error('leadId 与 commentLeadId 必须二选一');
      const stepIndex = Number(a.stepIndex);
      if (!['pending', 'done', 'skipped'].includes(a.status ?? '')) throw new Error('status 非法：须为 pending/done/skipped');
      const d = openDb();
      const table = hasLead ? 'leads' : 'comment_leads';
      const id = (hasLead ? a.leadId : a.commentLeadId)!;
      const row = d.prepare(`SELECT follow_up_strategy FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`${hasLead ? '线索' : '评论线索'} ${id} 不存在`);
      const strategy = parseFollowUpStrategy(row.follow_up_strategy);
      if (!strategy) throw new Error(`${hasLead ? '线索' : '评论线索'} ${id} 无有效跟进策略`);
      const next = updateStrategyStep(strategy, stepIndex, {
        status: a.status!,
        ...(a.result !== undefined ? { result: String(a.result) } : {}),
        ...(a.doneAt !== undefined ? { doneAt: String(a.doneAt) } : {}),
        operator: 'workbuddy',
      });
      if (!next) throw new Error(`stepIndex ${stepIndex} 越界（策略共 ${strategy.steps.length} 步）`);
      d.prepare(`UPDATE ${table} SET follow_up_strategy = ?, updated_at = ? WHERE id = ?`)
        .run(stringifyFollowUpStrategy(next), nowIso(), id);
      return { updated: true, [hasLead ? 'leadId' : 'commentLeadId']: id, stepIndex, status: a.status };
    },
  });

  /* ---------- 评论线索 ---------- */
  reg({
    def: {
      name: 'zhike_list_comment_leads',
      description: '查询社媒评论挖掘出的评论线索（comment_leads 表），按意向分排序',
      inputSchema: s('', {
        stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
        platform: '平台（如 小红书 / 抖音）',
        limit: { type: 'number', description: '条数上限，默认 20' },
      }),
    },
    run(args) {
      const { stage, platform, limit = 20 } = args as { stage?: string; platform?: string; limit?: number };
      assertEnum('stage', stage, COMMENT_STAGE);
      const clauses: string[] = [];
      const params: Array<string | number | null> = [];
      if (stage) { clauses.push('stage = ?'); params.push(stage); }
      if (platform) { clauses.push('platform = ?'); params.push(platform); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = openDb()
        .prepare(`SELECT id, platform, source_type, author_name, author_user_id, comment_text,
          comment_count, intent_score, intent_signals, summary, suggested_reply, suggested_dm,
          hook, follow_up_strategy, stage, quality, imported_lead_id, first_seen_at, last_seen_at
          FROM comment_leads ${where} ORDER BY intent_score DESC, last_seen_at DESC LIMIT ?`)
        .all(...params, Math.min(Number(limit) || 20, 200)) as Record<string, unknown>[];
      return listShape(rows.map((r) => ({
          ...r,
          intent_signals: parseJson(r.intent_signals, []),
          follow_up_strategy: parseFollowUpStrategy(r.follow_up_strategy),
          imported_lead_id: r.imported_lead_id || null,
        })), 'commentLeads');
    },
  });

  reg({
    def: {
      name: 'zhike_update_comment_lead',
      description: '更新评论线索的阶段（New/Replied/Messaged/Contacted/Imported/Discarded）或建议话术或跟进策略',
      inputSchema: s('', {
        id: '评论线索 id',
        stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
        suggestedReply: '建议回复话术',
        suggestedDm: '建议私信话术',
        followUpStrategy: { type: 'object', description: 'v17.6 跟进策略 { version, intentLevel, intentScore, rationale, channels, entryHook, steps:[{at,channel,action,script,goal}], nextAction, nextAt, generatedAt, generatedBy }' },
      }, ['id']),
    },
    run(args) {
      const a = args as { id?: string; stage?: string; suggestedReply?: string; suggestedDm?: string; followUpStrategy?: unknown };
      const id = requireStr(args, 'id');
      assertEnum('stage', a.stage, COMMENT_STAGE);
      const d = openDb();
      if (!d.prepare(`SELECT id FROM comment_leads WHERE id = ?`).get(id)) {
        throw new Error(`评论线索 ${id} 不存在`);
      }
      const sets: string[] = [];
      const params: Array<string | number | null> = [];
      if (a.stage) { sets.push(`stage = ?`); params.push(a.stage); }
      if (a.suggestedReply !== undefined) { sets.push(`suggested_reply = ?`); params.push(String(a.suggestedReply)); }
      if (a.suggestedDm !== undefined) { sets.push(`suggested_dm = ?`); params.push(String(a.suggestedDm)); }
      if (a.followUpStrategy !== undefined) { sets.push(`follow_up_strategy = ?`); params.push(stringifyFollowUpStrategy(a.followUpStrategy)); }
      if (sets.length === 0) throw new Error('未提供任何要更新的字段');
      sets.push(`updated_at = ?`);
      params.push(nowIso(), id);
      d.prepare(`UPDATE comment_leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      return { updated: true, id };
    },
  });

  reg({
    def: {
      name: 'zhike_import_comment_lead',
      description: '把一条评论线索转为 CRM 线索（建档 + 阶段推进 Imported + 回写 imported_lead_id，手机号重复则自动挂到已有线索）',
      inputSchema: s('', {
        id: '评论线索 id',
        grade: { type: 'string', enum: LEAD_GRADE, description: '导入后的分级，默认 B' },
        phone: '补充手机号（可选，用于去重与建档）',
      }, ['id']),
    },
    run(args) {
      const a = args as { id?: string; grade?: string; phone?: string };
      const id = requireStr(args, 'id');
      assertEnum('grade', a.grade, LEAD_GRADE);
      const d = openDb();
      const c = d.prepare(`SELECT * FROM comment_leads WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!c) throw new Error(`评论线索 ${id} 不存在`);
      if (c.imported_lead_id) {
        return { imported: false, leadId: c.imported_lead_id, message: '该评论线索已转线索' };
      }
      const leadId = `mcp-${randomUUID()}`;
      const now = nowIso();
      const targetLeadId = withTransaction(d, () => {
        let target = leadId;
        const phone = (a.phone ?? '').toString().trim();
        if (phone) {
          const dup = d
            .prepare(`SELECT id FROM leads WHERE phone = ? AND (merged_into IS NULL OR merged_into = '') LIMIT 1`)
            .get(phone) as { id: string } | undefined;
          if (dup) target = dup.id;
        }
        if (target === leadId) {
          d.prepare(
            `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
               next_follow_up, follow_up_count, follow_up_history, is_customer_created,
               initial_score, suggested_reply, follow_up_strategy, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'Following', '', 0, '[]', 0, ?, ?, ?, ?, ?)`
          ).run(
            leadId, String(c.author_name ?? ''), phone || '', `评论-${String(c.platform ?? '')}`,
            (a.grade as string) ?? 'B', String(c.summary ?? '') || String(c.comment_text ?? ''), 0,
            Number(c.intent_score) || 0, String(c.suggested_reply ?? ''), String(c.follow_up_strategy ?? ''), now, now,
          );
        } else {
          // v17.6 手机号命中已有线索：策略补写到目标（仅当目标该列为空，不覆盖已有策略）
          const strategy = String(c.follow_up_strategy ?? '');
          if (strategy) {
            d.prepare(`UPDATE leads SET follow_up_strategy = ?, updated_at = ?
                       WHERE id = ? AND (follow_up_strategy IS NULL OR follow_up_strategy = '')`)
              .run(strategy, now, target);
          }
        }
        d.prepare(
          `UPDATE comment_leads SET stage = 'Imported', imported_lead_id = ?, updated_at = ? WHERE id = ?`
        ).run(target, now, id);
        return target;
      });
      // 溯源留痕：comment_leads → leads 的转换事件（zhike_trace 按 CRM 线索 id 可查）
      rpaAudit.append({
        id: `rpaudit_${randomUUID()}`,
        runId: String(targetLeadId),
        at: now,
        event: 'trace',
        platform: String(c.platform ?? '-'),
        scriptVersion: '-',
        detail: `评论线索转换：comment_leads ${id}（${String(c.author_name ?? '')}）→ leads ${targetLeadId}；来源页面 ${String(c.content_ref ?? '-')}；通道 ${String(c.source_type ?? '-')}`,
      });
      return { imported: true, leadId: targetLeadId };
    },
  });

  /* ---------- B2B 企业线索 ---------- */
  reg({
    def: {
      name: 'zhike_list_b2b_companies',
      description: '查询 B2B 浏览引擎挖掘出的企业线索（b2b_companies 表），按评分排序',
      inputSchema: s('', {
        status: { type: 'string', enum: B2B_STATUS, description: '状态' },
        minScore: { type: 'number', description: '最低评分' },
        keyword: '关键词（匹配名称/地区/网站）',
        limit: { type: 'number', description: '条数上限，默认 20' },
      }),
    },
    run(args) {
      const { status, minScore, keyword, limit = 20 } = args as { status?: string; minScore?: number; keyword?: string; limit?: number };
      assertEnum('status', status, B2B_STATUS);
      const clauses: string[] = [];
      const params: Array<string | number | null> = [];
      if (status) { clauses.push('status = ?'); params.push(status); }
      if (minScore !== undefined) { clauses.push('score >= ?'); params.push(Number(minScore) || 0); }
      if (keyword) { clauses.push('(name LIKE ? OR region LIKE ? OR website LIKE ?)'); params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = openDb()
        .prepare(`SELECT id, name, source, source_url, website, region, scale, signals, score,
          status, relevance, relevance_score, first_seen_at, updated_at
          FROM b2b_companies ${where} ORDER BY score DESC, updated_at DESC LIMIT ?`)
        .all(...params, Math.min(Number(limit) || 20, 200)) as Record<string, unknown>[];
      return listShape(rows.map((r) => ({ ...r, signals: parseJson(r.signals, []) })), 'companies');
    },
  });

  reg({
    def: {
      name: 'zhike_import_b2b_company',
      description: '把一条 B2B 企业线索导入 CRM 线索池（建档 + 状态推进 Imported）',
      inputSchema: s('', { id: 'B2B 企业 id' }, ['id']),
    },
    run(args) {
      const id = requireStr(args, 'id');
      const d = openDb();
      const c = d.prepare(`SELECT * FROM b2b_companies WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!c) throw new Error(`B2B 企业 ${id} 不存在`);
      if (c.status === 'Imported') {
        return { imported: false, message: '该企业已导入过线索池' };
      }
      const leadId = `mcp-${randomUUID()}`;
      const now = nowIso();
      const signals = parseJson(c.signals, []) as string[];
      const leadIdOut = withTransaction(d, () => {
        d.prepare(
          `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
             next_follow_up, follow_up_count, follow_up_history, is_customer_created,
             initial_score, suggested_reply, created_at, updated_at)
           VALUES (?, ?, '', ?, 'B', ?, 0, 'Following', '', 0, '[]', 0, ?, ?, ?, ?)`
        ).run(
          leadId, String(c.name ?? ''), `B2B-${String(c.source ?? '')}`,
          [c.region && `地区：${c.region}`, c.scale && `规模：${c.scale}`, signals.length ? `信号：${signals.join('；')}` : '']
            .filter(Boolean).join('；'),
          (c.relevance_score as number) ?? (c.score as number) ?? 0,
          (c.source_url as string) || (c.website as string) || '', now, now,
        );
        d.prepare(`UPDATE b2b_companies SET status = 'Imported', updated_at = ? WHERE id = ?`).run(now, id);
        return leadId;
      });
      // 溯源留痕：b2b_companies → leads 的转换事件（zhike_trace 按 CRM 线索 id 可查）
      rpaAudit.append({
        id: `rpaudit_${randomUUID()}`,
        runId: String(leadIdOut),
        at: now,
        event: 'trace',
        platform: '-',
        scriptVersion: '-',
        detail: `B2B 企业转换：b2b_companies ${id}（${String(c.name ?? '')}）→ leads ${leadIdOut}；来源 ${String(c.source ?? '-')} ${String(c.source_url ?? '')}`,
      });
      return { imported: true, leadId: leadIdOut };
    },
  });

  /* ---------- 数据源信息 ---------- */
  reg({
    def: {
      name: 'zhike_db_info',
      description: '查看当前连接的 ops.db 路径与包含的数据表（诊断用）',
      inputSchema: s('无参数'),
    },
    run() {
      const d = openDb();
      const tables = (d
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
        .all() as { name: string }[]).map((r) => r.name);
      return {
        dbPath: deps.dbPath,
        exists: true,
        tables,
        hint: 'schema 详情见项目 skill references/schema.md',
      };
    },
  });

  /* ---------- 系统域（V11-T2） ---------- */
  reg({
    def: {
      name: 'zhike_health',
      description: '客户端内嵌 MCP 健康探测：运行时长 + 数据库可用性（指挥前置检查）',
      inputSchema: s('无参数'),
    },
    run() {
      try {
        openDb();
      } catch {
        dbOk = false;
      }
      return { ok: true, dbOk, uptimeMs: Date.now() - startedAt };
    },
  });

  reg({
    def: {
      name: 'zhike_app_info',
      description: '客户端应用信息：版本/平台/库路径（指挥前状态探测）',
      inputSchema: s('无参数'),
    },
    run() {
      return {
        name: 'zhike-dtc',
        version: deps.appInfo?.version ?? '0.0.0',
        platform: deps.appInfo?.platform ?? process.platform,
        arch: deps.appInfo?.arch ?? process.arch,
        electron: deps.appInfo?.electron ?? '',
        chrome: deps.appInfo?.chrome ?? '',
        dbPath: deps.dbPath,
        uptimeMs: Date.now() - startedAt,
      };
    },
  });

  return { tools: list, startedAt, openDb };
}

/** 注册域工具（调度 / 采集 / 追踪）：deps 注入则注册，缺省跳过 */
export function registerDomainTools(list: Map<string, McpTool>, deps: McpHttpDeps): void {
  const s = (desc: string, props: Record<string, unknown> = {}, required: string[] = []): McpToolDef['inputSchema'] => ({
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: 'string', description: v } : v]),
    ),
    ...(required.length ? { required } : {}),
  });
  const reg = (t: McpTool) => list.set(t.def.name, t);
  const need = (domain: string): never => {
    throw new Error(`${domain} 服务不可用（客户端域未注入）`);
  };

  /* ---------- 调度（4，v14.0 无人值守基座） ---------- */
  const sched = deps.scheduler;
  const SCHEDULE_KINDS = ['rpa-capture', 'daily-report'];
  reg({
    def: { name: 'zhike_schedule_list', description: '列出全部定时任务（调度）：返回 {items, count}（items=调度数组；旧字段 schedules 兼容一版）。每条含名称/类型/平台/cron/启停状态/上次与下次执行时间', inputSchema: s('无参数') },
    run() {
      const f = sched?.list; if (!f) return need('调度');
      // 域服务返回裸数组（scheduleStore.list），在此包装为契约形状；不修改 service 层避免影响调度器内部调用
      return listShape(f() as unknown[], 'schedules');
    },
  });
  reg({
    def: { name: 'zhike_schedule_set', description: '新增或更新定时任务（参数平铺）：{ id?, name, kind: "rpa-capture"|"daily-report", cronExpr: "分 时 日 月 周", payload? }；rpa-capture 的 payload={ ruleId, urls? }。旧包装 {input:{...}} 兼容一版，v18 移除', inputSchema: s('新增/更新定时任务', {
      id: '调度 id（可选，带 id 为更新）',
      name: '任务名称（必填）',
      kind: { type: 'string', enum: SCHEDULE_KINDS, description: 'rpa-capture 采集 / daily-report 日报' },
      cronExpr: 'cron 表达式「分 时 日 月 周」（必填，如 "0 9 * * *"）',
      payload: { type: 'object', description: '任务载荷（rpa-capture: {ruleId, urls?}）' },
    }, ['name', 'cronExpr']) },
    run(args) {
      const f = sched?.set; if (!f) return need('调度');
      // v17.1：平铺为规范形状；旧 {input:{...}} 解包兼容一个版本（v18 移除）。
      // 判据：顶层无 name 时才解包，避免 Agent 同时传两种形状时静默丢数据。
      const a = args as Record<string, unknown>;
      const input = (a.input && !a.name ? a.input : a) as { id?: string; name?: string; kind?: string; cronExpr?: string; payload?: Record<string, unknown> };
      if (!input?.name || !input.cronExpr) throw new Error('缺少必填参数：name 与 cronExpr（如 "0 9 * * *"）');
      if (input.kind && !SCHEDULE_KINDS.includes(input.kind)) {
        throw new Error(`kind 仅允许：${SCHEDULE_KINDS.join(' / ')}`);
      }
      return f(input);
    },
  });
  reg({
    def: { name: 'zhike_schedule_toggle', description: '启用/停用定时任务（enabled: true|false；恢复启用后由调度器自动补算下次执行时间）', inputSchema: s('启停定时任务', { id: '调度 id', enabled: 'true|false' }, ['id', 'enabled']) },
    run(args) {
      const f = sched?.toggle; if (!f) return need('调度');
      const { id, enabled } = args as { id?: string; enabled?: boolean };
      if (!id || typeof enabled !== 'boolean') throw new Error('缺少必填参数：id 与 enabled(boolean)');
      return f(id, enabled);
    },
  });
  reg({
    def: { name: 'zhike_schedule_run_now', description: '立即执行一次指定定时任务（不等 cron 到点；计入 last_run_at 并重算下次执行时间）', inputSchema: s('立即执行定时任务', { id: '调度 id' }, ['id']) },
    run(args) {
      const f = sched?.runNow; if (!f) return need('调度');
      const id = (args as { id?: string }).id;
      if (!id) throw new Error('缺少必填参数：id');
      return f(id);
    },
  });

  /* ---------- 采集域（15，B3：本地 Chrome 扩展通道 + 通用采集引擎 + 全链溯源） ---------- */
  const col = deps.collect;
  reg({
    def: { name: 'zhike_ext_status', description: '浏览器桥连接状态：listening（桥监听）/port/connected（Chrome 扩展是否已连上）/tokenHint。采集前先探测', inputSchema: s('无参数') },
    run() { const f = col?.extStatus; if (!f) return need('采集'); return f(); },
  });
  reg({
    def: { name: 'zhike_ext_token', description: '返回浏览器桥完整连接令牌（本机信任模型）：粘贴进智客采集扩展弹窗即可建立连接', inputSchema: s('无参数') },
    run() { const f = col?.extToken; if (!f) return need('采集'); return f(); },
  });
  reg({
    def: { name: 'zhike_ext_tabs', description: '列出扩展侧全部 http(s) 标签页：返回 {items, count}（items=[{id,title,url}]；chrome:// 特权页不返回）。规则校准先取 tabId 再 zhike_ext_snapshot', inputSchema: s('列出标签页') },
    // collectFacade.extTabs() 经 browserCommand 走 ws 往返，是 async；必须先 await 拿到数组再包契约形状。
    // 直接把 Promise 传给 listShape 会得到 {items:{}, tabs:{}}（Promise 无 length、序列化成 {}）——v17.1 真机暴露。
    async run() {
      const f = col?.extTabs; if (!f) return need('采集');
      return listShape(await f() as unknown[], 'tabs');
    },
  });
  reg({
    def: { name: 'zhike_ext_open', description: '指挥扩展新开标签页加载目标 URL（http/https，等页面 complete 后返回 tabId）——规则校准前的开页动作，采集流程无需用户手动开页', inputSchema: s('打开目标页', { url: '目标页 http(s) 地址' }, ['url']) },
    run(args) {
      const f = col?.extOpen; if (!f) return need('采集');
      const url = (args as { url?: unknown }).url;
      if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('url 必须是合法 http(s) 地址');
      return f(url);
    },
  });
  reg({
    def: { name: 'zhike_ext_close', description: '关闭扩展侧标签页（校准/采集后的临时页清理）', inputSchema: s('关闭标签页', { tabId: '标签页 id（zhike_ext_open 或 zhike_ext_tabs 返回）' }, ['tabId']) },
    run(args) {
      const f = col?.extClose; if (!f) return need('采集');
      const tabId = (args as { tabId?: unknown }).tabId;
      if (typeof tabId !== 'number') throw new Error('tabId 必须是数字（zhike_ext_tabs 取得）');
      return f(tabId);
    },
  });
  reg({
    def: { name: 'zhike_ext_snapshot', description: '当前页结构快照（{title,url,anchorsSample,topSelectors}，供 AI 编写采集规则 itemSelector/fields/pagination）；tabId 缺省取活动标签页；settleMs 水合等待毫秒（默认 4000，重水合页建议 6000+）', inputSchema: s('当前页结构快照', { tabId: { type: 'number', description: '目标标签页 id（可选）' }, settleMs: { type: 'number', description: '水合等待毫秒（可选，默认 4000）' } }) },
    run(args) {
      const f = col?.extSnapshot; if (!f) return need('采集');
      const a = args as { tabId?: unknown; settleMs?: unknown };
      const out: { tabId?: number; settleMs?: number } = {};
      if (a.tabId !== undefined) out.tabId = Number(a.tabId);
      if (a.settleMs !== undefined && Number.isFinite(Number(a.settleMs))) out.settleMs = Number(a.settleMs);
      return f(out);
    },
  });
  reg({
    def: { name: 'zhike_rule_set', description: '保存/更新采集规则（JSON 契约：{name, startUrls, itemSelector?, fields:[{name,selector,attr?}], pagination?, limits?}；同 id 保存 version+1 留痕）。返回 {id, version}', inputSchema: s('保存采集规则', { rule: '{ name, startUrls, fields, itemSelector?, pagination?, limits? }（rule.id 缺省自动生成）' }, ['rule']) },
    run(args) {
      const f = col?.ruleSet; if (!f) return need('采集');
      const rule = (args as { rule?: unknown }).rule;
      if (!rule || typeof rule !== 'object') throw new Error('缺少必填参数 rule（采集规则对象，如 { name: "列表页", startUrls: ["https://…"], fields: [{ name: "title", selector: ".t" }] }）');
      return f(rule);
    },
  });
  reg({
    def: { name: 'zhike_rule_list', description: '列出全部采集规则：返回 {items, count}（items=[{id,name,version,startUrls,fields,updatedAt}]；旧字段 rules 兼容一版）', inputSchema: s('无参数') },
    run() {
      const f = col?.ruleList; if (!f) return need('采集');
      return listShape(f() as unknown[], 'rules');
    },
  });
  reg({
    def: { name: 'zhike_ext_task_run', description: '执行采集任务：ruleId（已存规则）或 rule（内联规则）二选一，urls 可覆盖起始 URL。立即返回 taskId 后台执行，进度用 zhike_task_status 轮询、结果用 zhike_dataset_list 读取', inputSchema: s('执行采集任务', { ruleId: '已存规则 id（与 rule 二选一）', rule: '内联规则对象（与 ruleId 二选一）', urls: { type: 'array', items: { type: 'string' }, description: '覆盖规则 startUrls 的起始 URL（可选）' } }) },
    run(args) {
      const f = col?.extTaskRun; if (!f) return need('采集');
      const a = args as { ruleId?: string; rule?: unknown; urls?: unknown };
      if ((!a.ruleId || typeof a.ruleId !== 'string') && (a.rule === undefined || a.rule === null)) {
        throw new Error('缺少必填参数：ruleId 或 rule 二选一');
      }
      const urls = Array.isArray(a.urls) ? a.urls.filter((u): u is string => typeof u === 'string') : undefined;
      return f(a.rule !== undefined && a.rule !== null ? { rule: a.rule, urls } : { ruleId: a.ruleId, urls });
    },
  });
  reg({
    def: { name: 'zhike_task_status', description: '查询采集任务详情：任务行（status/total/done/failed/collected 提取条数/skipped 去重跳过条数/finished_at）+ 条目明细（每 URL 的 pending|ok|failed 与 attempts）。Done 且 0 条入库时看 skipped>0 即「全被去重」', inputSchema: s('查询采集任务', { taskId: '任务 id（zhike_ext_task_run 返回）' }, ['taskId']) },
    run(args) {
      const f = col?.taskStatus; if (!f) return need('采集');
      return f(requireStr(args, 'taskId'));
    },
  });
  reg({
    def: { name: 'zhike_task_list', description: '列出采集任务（新任务在前，默认 50 条）：返回 {items, count}（items=任务数组，含状态/进度/规则/时间；旧字段 tasks 兼容一版）', inputSchema: s('列出采集任务', { limit: { type: 'number', description: '条数上限，默认 50' } }) },
    run(args) {
      const f = col?.taskList; if (!f) return need('采集');
      const limit = Number((args as { limit?: unknown }).limit);
      return listShape(f(Number.isFinite(limit) && limit > 0 ? limit : 50) as unknown[], 'tasks');
    },
  });
  reg({
    def: { name: 'zhike_task_retry', description: '重试采集任务：failed 条目重置 pending 后台续跑同一任务（断点续采）', inputSchema: s('重试采集任务', { taskId: '任务 id' }, ['taskId']) },
    run(args) {
      const f = col?.taskRetry; if (!f) return need('采集');
      return f(requireStr(args, 'taskId'));
    },
  });
  reg({
    def: { name: 'zhike_task_pause', description: '暂停采集任务（置 Paused；执行中的任务在下一轮循环前停止派发，pending 条目留给续采）', inputSchema: s('暂停采集任务', { taskId: '任务 id' }, ['taskId']) },
    run(args) {
      const f = col?.taskPause; if (!f) return need('采集');
      return f(requireStr(args, 'taskId'));
    },
  });
  reg({
    def: { name: 'zhike_dataset_list', description: '查询采集数据集（去重后的结构化记录）：返回 {items, count}（items=[{id,taskId,ruleId,url,record,capturedAt}]；旧字段 records 兼容一版）。可按 taskId 过滤，limit 默认 100', inputSchema: s('查询采集数据集', { taskId: '任务 id（可选）', limit: { type: 'number', description: '条数上限，默认 100' } }) },
    run(args) {
      const f = col?.datasetList; if (!f) return need('采集');
      const a = args as { taskId?: unknown; limit?: unknown };
      const query: { taskId?: string; limit?: number } = {};
      if (typeof a.taskId === 'string' && a.taskId.trim()) query.taskId = a.taskId.trim();
      const limit = Number(a.limit);
      if (Number.isFinite(limit) && limit > 0) query.limit = limit;
      // facade 已返回 {count, records}；此处补 items 规范字段（与 stdio 侧同构）
      const out = f(query) as { count: number; records: unknown[] };
      return { ...out, items: out.records };
    },
  });
  reg({
    def: { name: 'zhike_dataset_export', description: '导出采集数据集为 CSV（UTF-8 BOM，RFC 4180；列 = url/captured_at/记录字段并集），落盘 exports/ 并返回文件路径', inputSchema: s('导出采集数据集', { taskId: '任务 id', outPath: '输出路径（可选，默认 exports/dataset-<taskId>-<时间戳>.csv）' }, ['taskId']) },
    run(args) {
      const f = col?.datasetExport; if (!f) return need('采集');
      const a = args as { taskId?: unknown; outPath?: unknown };
      const taskId = typeof a.taskId === 'string' && a.taskId.trim() ? a.taskId.trim() : '';
      if (!taskId) throw new Error('缺少必填参数 taskId');
      return f({ taskId, outPath: typeof a.outPath === 'string' && a.outPath.trim() ? a.outPath.trim() : undefined, exportDir: deps.exportDir, dbDir: path.dirname(deps.dbPath) });
    },
  });
  reg({
    def: { name: 'zhike_trace', description: '全链溯源（回答「这条线索怎么来的」）：leadId（CRM mcp-* 或评论线索 id）/ taskId / datasetId 三选一，串联 线索 ↔ 采集记录(dataset) ↔ 采集任务(task) ↔ 规则版本(rule) ↔ 审计事件(rpa_audit_log)，并判定采集通道（扩展引擎 / RPA·API）', inputSchema: s('全链溯源', { leadId: '线索 id（CRM 线索或评论线索 id，可选）', taskId: '采集任务 id（可选）', datasetId: '采集记录 id（可选）' }) },
    run(args) {
      const f = col?.trace; if (!f) return need('采集');
      const a = args as { leadId?: unknown; taskId?: unknown; datasetId?: unknown };
      const input: { leadId?: string; taskId?: string; datasetId?: string } = {};
      for (const k of ['leadId', 'taskId', 'datasetId'] as const) {
        if (typeof a[k] === 'string' && (a[k] as string).trim()) input[k] = (a[k] as string).trim();
      }
      if (Object.keys(input).length === 0) throw new Error('leadId / taskId / datasetId 三选一，至少提供一个');
      if (Object.keys(input).length > 1) throw new Error('leadId / taskId / datasetId 只能提供一个');
      return f(input);
    },
  });

}
