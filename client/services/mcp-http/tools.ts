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
  /** RPA 数据链域依赖（复核 + YouTube API 通道；缺省则相关工具报错） */
  rpa?: Record<string, (...args: unknown[]) => unknown>;
  /** 调度域依赖（v14.0 注入 scheduler 服务：list/set/toggle/run_now） */
  scheduler?: Record<string, (...args: unknown[]) => unknown>;
  /** 采集域依赖（B3 注入 collect facade：本地 Chrome 扩展通道 + 通用采集引擎） */
  collect?: Record<string, (...args: unknown[]) => unknown>;
  /** 工作流域依赖（v15.2 注入 workflow executor：list/get/run/status/results） */
  workflow?: Record<string, (...args: unknown[]) => unknown>;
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
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const LEAD_COLS = `id, name, phone, source, grade, demand, budget, status,
  next_follow_up, follow_up_count, follow_up_history, quality, merged_into,
  is_customer_created, initial_score, suggested_reply, created_at, updated_at`;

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
      return { days, series };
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
      return { platforms: rows };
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
      return { count: rows.length, leads: rows.map(mapLeadRow) };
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
      description: '向智客线索池新增一条线索（手机号重复时软去重不建档）。name 与 source 必填',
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
      return { created: true, leadId: id };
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
          hook, stage, quality, imported_lead_id, first_seen_at, last_seen_at
          FROM comment_leads ${where} ORDER BY intent_score DESC, last_seen_at DESC LIMIT ?`)
        .all(...params, Math.min(Number(limit) || 20, 200)) as Record<string, unknown>[];
      return {
        count: rows.length,
        commentLeads: rows.map((r) => ({
          ...r,
          intent_signals: parseJson(r.intent_signals, []),
          imported_lead_id: r.imported_lead_id || null,
        })),
      };
    },
  });

  reg({
    def: {
      name: 'zhike_update_comment_lead',
      description: '更新评论线索的阶段（New/Replied/Messaged/Contacted/Imported/Discarded）或建议话术',
      inputSchema: s('', {
        id: '评论线索 id',
        stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
        suggestedReply: '建议回复话术',
        suggestedDm: '建议私信话术',
      }, ['id']),
    },
    run(args) {
      const a = args as { id?: string; stage?: string; suggestedReply?: string; suggestedDm?: string };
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
               initial_score, suggested_reply, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'Following', '', 0, '[]', 0, ?, ?, ?, ?)`
          ).run(
            leadId, String(c.author_name ?? ''), phone || '', `评论-${String(c.platform ?? '')}`,
            (a.grade as string) ?? 'B', String(c.summary ?? '') || String(c.comment_text ?? ''), 0,
            Number(c.intent_score) || 0, String(c.suggested_reply ?? ''), now, now,
          );
        }
        d.prepare(
          `UPDATE comment_leads SET stage = 'Imported', imported_lead_id = ?, updated_at = ? WHERE id = ?`
        ).run(target, now, id);
        return target;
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
      return {
        count: rows.length,
        companies: rows.map((r) => ({ ...r, signals: parseJson(r.signals, []) })),
      };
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
      return withTransaction(d, () => {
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
        return { imported: true, leadId };
      });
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

/** 注册域工具（rpa 数据链 / 调度 / 工作流）：deps 注入则注册，缺省跳过 */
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

  /* ---------- RPA 数据链（复核 + YouTube API 通道；采集执行 = 本地 Chrome 扩展，B 阶段接入） ---------- */
  const rpa = deps.rpa;
  reg({
    def: { name: 'zhike_rpa_approve', description: '审核通过采集评论（ids 批量）', inputSchema: s('', { ids: { type: 'array', items: { type: 'string' }, description: '捕获记录 id 列表' } }, ['ids']) },
    run(args) { const f = rpa?.reviewApprove; if (!f) return need('RPA'); return f((args as { ids: string[] }).ids); },
  });
  reg({
    def: { name: 'zhike_rpa_ignore', description: '审核忽略采集评论（ids 批量）', inputSchema: s('', { ids: { type: 'array', items: { type: 'string' }, description: '捕获记录 id 列表' } }, ['ids']) },
    run(args) { const f = rpa?.reviewIgnore; if (!f) return need('RPA'); return f((args as { ids: string[] }).ids); },
  });

  /* ---------- YouTube 官方 API 采集（API 优先；Key 走 secure-store 加密存储） ---------- */
  reg({
    def: { name: 'zhike_youtube_api_key_set', description: '配置 YouTube Data API v3 的 API Key（secure-store 加密存储）。key=Google Cloud Console 创建的 API Key（需先启用 YouTube Data API v3）；传空串清除', inputSchema: s('', { key: { type: 'string', description: 'API Key，空串=清除' } }, ['key']) },
    run(args) {
      const f = rpa?.youtubeApiKeySet;
      if (!f) return need('RPA');
      const key = (args as { key?: unknown }).key;
      if (typeof key !== 'string') throw new Error('缺少必填参数：key（Google Cloud Console 创建的 API Key 字符串）');
      return f(key);
    },
  });
  reg({
    def: { name: 'zhike_youtube_api_collect', description: 'YouTube 官方 API 采集：按关键词搜索视频并拉取评论，与 RPA 通道共用分级→复核→转线索链路。input={ keyword, maxVideos?(1~25,默认5), commentsPerVideo?(1~100,默认50) }。注意配额：search 每次 100 units（免费日配额 10000），commentThreads 每次 1 unit', inputSchema: s('', { input: '{ keyword: string, maxVideos?: number, commentsPerVideo?: number }' }, ['input']) },
    run(args) {
      const f = rpa?.youtubeApiCollect;
      if (!f) return need('RPA');
      const input = (args as { input?: unknown }).input as { keyword?: unknown } | undefined;
      if (!input || typeof input.keyword !== 'string') {
        throw new Error('缺少必填参数：input.keyword（如 { input: { keyword: "装修公司", maxVideos: 5 } }）');
      }
      return f(input as never);
    },
  });

  /* ---------- 调度（4，v14.0 无人值守基座） ---------- */
  const sched = deps.scheduler;
  const SCHEDULE_KINDS = ['rpa-capture', 'daily-report'];
  reg({
    def: { name: 'zhike_schedule_list', description: '列出全部定时任务（调度）：名称/类型/平台/cron/启停状态/上次与下次执行时间', inputSchema: s('无参数') },
    run() { const f = sched?.list; if (!f) return need('调度'); return f(); },
  });
  reg({
    def: { name: 'zhike_schedule_set', description: '新增或更新定时任务。input={ id?, name, kind: "rpa-capture"|"daily-report", cronExpr: "分 时 日 月 周", payload? }；rpa-capture 的 payload={ ruleId, urls? }（collect 采集规则任务，B3 通道契约）', inputSchema: s('新增/更新定时任务', { input: '{ id?, name, kind, cronExpr, payload? }' }, ['input']) },
    run(args) {
      const f = sched?.set; if (!f) return need('调度');
      const input = (args as { input?: { id?: string; name?: string; kind?: string; cronExpr?: string; payload?: Record<string, unknown> } }).input;
      if (!input?.name || !input.cronExpr) throw new Error('缺少必填参数：input.name 与 input.cronExpr（如 "0 9 * * *"）');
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

  /* ---------- 采集域（12，B3：本地 Chrome 扩展通道 + 通用采集引擎） ---------- */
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
    def: { name: 'zhike_ext_snapshot', description: '当前页结构快照（{title,url,anchorsSample,topSelectors}，供 AI 编写采集规则 itemSelector/fields/pagination）；tabId 缺省取活动标签页', inputSchema: s('当前页结构快照', { tabId: { type: 'number', description: '目标标签页 id（可选）' } }) },
    run(args) {
      const f = col?.extSnapshot; if (!f) return need('采集');
      const tabId = (args as { tabId?: unknown }).tabId;
      return f(tabId === undefined ? {} : { tabId: Number(tabId) });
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
    def: { name: 'zhike_rule_list', description: '列出全部采集规则（id/name/version/startUrls/字段数/更新时间）', inputSchema: s('无参数') },
    run() { const f = col?.ruleList; if (!f) return need('采集'); return f(); },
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
    def: { name: 'zhike_task_status', description: '查询采集任务详情：任务行（status/total/done/failed/finished_at）+ 条目明细（每 URL 的 pending|ok|failed 与 attempts）', inputSchema: s('查询采集任务', { taskId: '任务 id（zhike_ext_task_run 返回）' }, ['taskId']) },
    run(args) {
      const f = col?.taskStatus; if (!f) return need('采集');
      return f(requireStr(args, 'taskId'));
    },
  });
  reg({
    def: { name: 'zhike_task_list', description: '列出采集任务（新任务在前，默认 50 条）：状态/进度/规则/时间', inputSchema: s('列出采集任务', { limit: { type: 'number', description: '条数上限，默认 50' } }) },
    run(args) {
      const f = col?.taskList; if (!f) return need('采集');
      const limit = Number((args as { limit?: unknown }).limit);
      return f(Number.isFinite(limit) && limit > 0 ? limit : 50);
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
    def: { name: 'zhike_dataset_list', description: '查询采集数据集（去重后的结构化记录）：可按 taskId 过滤，limit 默认 100', inputSchema: s('查询采集数据集', { taskId: '任务 id（可选）', limit: { type: 'number', description: '条数上限，默认 100' } }) },
    run(args) {
      const f = col?.datasetList; if (!f) return need('采集');
      const a = args as { taskId?: unknown; limit?: unknown };
      const query: { taskId?: string; limit?: number } = {};
      if (typeof a.taskId === 'string' && a.taskId.trim()) query.taskId = a.taskId.trim();
      const limit = Number(a.limit);
      if (Number.isFinite(limit) && limit > 0) query.limit = limit;
      return f(query);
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

  /* ---------- 工作流（5，v15.2 内置流程面 —— 产品价值主入口，优先于底层工具） ---------- */
  const wf = deps.workflow;
  reg({
    def: { name: 'workflow_list', description: '列出内置工作流（获客业务流程：名称/场景/输入字段/步骤数/对应 Skill）。执行业务请优先用 workflow_run，不要拼装底层工具', inputSchema: s('无参数') },
    run() { const f = wf?.list; if (!f) return need('工作流'); return f(); },
  });
  reg({
    def: { name: 'workflow_get', description: '获取工作流详情（定义/步骤链/输入输出 schema/MCP 映射/Skill），workflow_run 前用于确认参数', inputSchema: s('获取工作流详情', { workflow_id: '工作流 id（见 workflow_list）' }, ['workflow_id']) },
    run(args) {
      const f = wf?.get; if (!f) return need('工作流');
      const id = (args as { workflow_id?: string }).workflow_id;
      if (!id) throw new Error('缺少必填参数：workflow_id');
      return f(id);
    },
  });
  reg({
    def: { name: 'workflow_run', description: '异步执行内置工作流（立即返回 task_id，用 workflow_status 轮询进度、workflow_get_results 取结果；不阻塞本次调用）', inputSchema: s('执行工作流', { workflow_id: '工作流 id', parameters: '输入参数（object，字段见 workflow_get 的 inputFields）', triggered_by: '触发来源标记（可选，desktop|mcp）' }, ['workflow_id']) },
    run(args) {
      const f = wf?.run; if (!f) return need('工作流');
      const a = args as { workflow_id?: string; parameters?: Record<string, unknown>; triggered_by?: string };
      if (!a.workflow_id) throw new Error('缺少必填参数：workflow_id');
      return f(a.workflow_id, a.parameters ?? {}, a.triggered_by ?? 'mcp');
    },
  });
  reg({
    def: { name: 'workflow_status', description: '查询工作流执行状态（状态机 + 步骤明细：每步 status/attempts/输出摘要）', inputSchema: s('查询工作流执行状态', { task_id: '运行 id（workflow_run 返回的 task_id）' }, ['task_id']) },
    run(args) {
      const f = wf?.status; if (!f) return need('工作流');
      const id = (args as { task_id?: string }).task_id;
      if (!id) throw new Error('缺少必填参数：task_id');
      return f(id);
    },
  });
  reg({
    def: { name: 'workflow_get_results', description: '获取工作流执行结果（收口 result：各步骤输出/采集计数/线索转化/导出文件路径/证据），供外部 AI 分析组织', inputSchema: s('获取工作流结果', { task_id: '运行 id' }, ['task_id']) },
    run(args) {
      const f = wf?.results; if (!f) return need('工作流');
      const id = (args as { task_id?: string }).task_id;
      if (!id) throw new Error('缺少必填参数：task_id');
      return f(id);
    },
  });
  reg({
    def: { name: 'workflow_resume', description: '续跑已暂停（paused，复核闸）的工作流运行：人工/Agent 复核后（zhike_rpa_approve/ignore）调用，从检查点继续后续步骤', inputSchema: s('续跑工作流', { task_id: '运行 id（paused 状态的运行）' }, ['task_id']) },
    run(args) {
      const f = wf?.resume; if (!f) return need('工作流');
      const id = (args as { task_id?: string }).task_id;
      if (!id) throw new Error('缺少必填参数：task_id');
      return f(id);
    },
  });
  reg({
    def: { name: 'workflow_cancel', description: '取消运行中的工作流（步边界优雅收口为 aborted；仅运行中可取消）', inputSchema: s('取消工作流', { task_id: '运行 id' }, ['task_id']) },
    run(args) {
      const f = wf?.cancel; if (!f) return need('工作流');
      const id = (args as { task_id?: string }).task_id;
      if (!id) throw new Error('缺少必填参数：task_id');
      return f(id);
    },
  });
}
