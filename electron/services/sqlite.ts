/**
 * SQLite 数据库服务 —— 线上运营模块专用持久化层
 *
 * 数据库文件位置：<userData>/ops.db
 * 使用 better-sqlite3（同步 API），适合主进程单次启动的桌面应用。
 *
 * 表结构：
 *   schedule_items — 排期任务
 *   content_plans  — 平台目标配置
 *   ops_plans      — AI 飞轮计划
 *   ticket_logs    — 任务执行日志
 */

import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3');

import { TICKET_NEXT_TYPE, canAdvanceTicket } from '../shared/ticket-flow';

// ---------- 类型定义 ----------

export interface ScheduleItemRow {
  id: string;
  date: string;
  platform: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
  title: string;
  type: 'Video' | 'Article' | 'Campaign';
  status: 'Planned' | 'Published';
  time: string | null;
  content: string | null;
  exposure: number;
  clicks: number;
  leadsCaptured: number;
  publishedAt: string | null;
  publishedUrl: string | null;
  channelAccountId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContentPlanRow {
  platform: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
  weeklyTarget: number;
  directions: string; // JSON array string
  updatedAt: string;
}

export interface OpsPlanRow {
  weekStart: string;
  theme: string;
  themeDescription: string;
  platformPlans: string; // JSON string
  generatedAt: string;
  basedOnReview: number; // 0 | 1
}

export interface TicketLogRow {
  id: string;
  title: string;
  platform: string;
  at: string;
}

export interface ScheduleQuery {
  fromDate?: string;
  toDate?: string;
  status?: 'Planned' | 'Published';
  platform?: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
}

// ---------- 单例数据库 ----------

let db: any = null;

/** 获取共享数据库连接（渠道账号存储等兄弟模块复用） */
export function getDb() {
  if (db) return db;
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'ops.db');

  // 确保目录存在
  fs.mkdirSync(userDataPath, { recursive: true });

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  initSchema();
  return db;
}

/** schema 版本：仅作记录与排障用（迁移判定走幂等的列探测，见 initSchema 末尾） */
const SCHEMA_VERSION = 1;

function initSchema() {
  const d = db;

  d.exec(`
    CREATE TABLE IF NOT EXISTS schedule_items (
      id            TEXT PRIMARY KEY,
      date          TEXT NOT NULL,
      platform      TEXT NOT NULL CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      title         TEXT NOT NULL,
      type          TEXT NOT NULL CHECK (type IN ('Video','Article','Campaign')),
      status        TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned','Published')),
      time          TEXT,
      content       TEXT,
      exposure      INTEGER DEFAULT 0,
      clicks        INTEGER DEFAULT 0,
      leads_captured INTEGER DEFAULT 0,
      published_at  TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_schedule_items_date
      ON schedule_items(date);
    CREATE INDEX IF NOT EXISTS idx_schedule_items_platform
      ON schedule_items(platform);
    CREATE INDEX IF NOT EXISTS idx_schedule_items_status
      ON schedule_items(status);

    CREATE TABLE IF NOT EXISTS content_plans (
      platform      TEXT PRIMARY KEY CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      weekly_target INTEGER NOT NULL DEFAULT 2,
      directions    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ops_plans (
      week_start        TEXT PRIMARY KEY,
      theme             TEXT NOT NULL,
      theme_description TEXT,
      platform_plans    TEXT NOT NULL,
      generated_at      TEXT NOT NULL,
      based_on_review   INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ticket_logs (
      id       TEXT PRIMARY KEY,
      title    TEXT NOT NULL,
      platform TEXT NOT NULL CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      at       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ticket_logs_at
      ON ticket_logs(at);

    CREATE TABLE IF NOT EXISTS channel_accounts (
      id             TEXT PRIMARY KEY,
      platform       TEXT NOT NULL,
      name           TEXT NOT NULL,
      mode           TEXT NOT NULL DEFAULT 'semi-auto' CHECK (mode IN ('api','semi-auto')),
      credentials    TEXT NOT NULL,
      token_cache    TEXT,
      status         TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','connected','expired','disabled')),
      last_checked   TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id                    TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      phone                 TEXT NOT NULL DEFAULT '',
      source                TEXT NOT NULL,
      grade                 TEXT NOT NULL CHECK (grade IN ('A','B','C')) DEFAULT 'B',
      demand                TEXT NOT NULL DEFAULT '',
      budget                REAL NOT NULL DEFAULT 0,
      status                TEXT NOT NULL CHECK (status IN ('Following','Valid','Invalid','Appointed','Converted')) DEFAULT 'Valid',
      next_follow_up        TEXT NOT NULL DEFAULT '',
      follow_up_count       INTEGER NOT NULL DEFAULT 0,
      follow_up_history     TEXT NOT NULL DEFAULT '[]',
      is_customer_created   INTEGER NOT NULL DEFAULT 0,
      from_capture_id       TEXT,
      initial_score         INTEGER NOT NULL DEFAULT 0,
      suggested_reply       TEXT NOT NULL DEFAULT '',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_source  ON leads(source);
    CREATE INDEX IF NOT EXISTS idx_leads_capture ON leads(from_capture_id);

    CREATE TABLE IF NOT EXISTS tickets (
      id                      TEXT PRIMARY KEY,
      type                    TEXT NOT NULL CHECK (type IN
        ('LeadFollowUp','Appointment','Reception','Measurement','Design','RequirementConfirmation','OperationalExecution')),
      status                  TEXT NOT NULL CHECK (status IN
        ('Pending','InProgress','ToBeAppointed','Appointed','Arrived','Completed','Terminated')) DEFAULT 'Pending',
      lead_id                 TEXT,
      customer_name           TEXT NOT NULL DEFAULT '',
      customer_phone          TEXT NOT NULL DEFAULT '',
      assigned_to             TEXT NOT NULL DEFAULT '',
      appointment_time        TEXT NOT NULL DEFAULT '',
      appointment_location    TEXT NOT NULL DEFAULT '',
      due_date                TEXT NOT NULL DEFAULT '',
      lead_grade              TEXT,
      status_history          TEXT NOT NULL DEFAULT '[]',
      attachments             TEXT NOT NULL DEFAULT '[]',
      related_ticket_ids      TEXT NOT NULL DEFAULT '[]',
      reception_scheme_confirmed INTEGER NOT NULL DEFAULT 0,
      reception_scheme_notes  TEXT NOT NULL DEFAULT '',
      reception_deep_demands  TEXT NOT NULL DEFAULT '{}',
      design_requirements     TEXT NOT NULL DEFAULT '',
      design_cycle            TEXT NOT NULL DEFAULT '',
      design_files            TEXT NOT NULL DEFAULT '{}',
      measurement_address     TEXT NOT NULL DEFAULT '',
      measurement_person      TEXT NOT NULL DEFAULT '',
      measurement_data        TEXT NOT NULL DEFAULT '{}',
      appointment_type        TEXT,
      contact_person          TEXT,
      communication_notes     TEXT,
      demand_preference       TEXT,
      budget                  REAL,
      grade_reason            TEXT,
      service_content         TEXT,
      experience_feedback     TEXT,
      preliminary_demand      TEXT,
      scheme_files            TEXT NOT NULL DEFAULT '[]',
      signed_confirmation_url TEXT,
      requirement_list        TEXT,
      requirement_list_url    TEXT,
      execution_time          TEXT,
      execution_standard      TEXT,
      actual_execution_time   TEXT,
      exposure_count          INTEGER,
      engagement_count        INTEGER,
      lead_count              INTEGER,
      ops_schedule_id         TEXT,
      ops_stage               TEXT,
      created_at              TEXT NOT NULL,
      updated_at              TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_type   ON tickets(type);
    CREATE INDEX IF NOT EXISTS idx_tickets_lead   ON tickets(lead_id);

    CREATE TABLE IF NOT EXISTS contracts (
      id            TEXT PRIMARY KEY,
      lead_id        TEXT NOT NULL,
      customer_name  TEXT NOT NULL,
      amount         REAL NOT NULL DEFAULT 0,
      status         TEXT NOT NULL DEFAULT 'Quoted' CHECK (status IN ('Quoted','Signed','Paid','Completed')),
      items          TEXT NOT NULL DEFAULT '[]',
      cds_delivery_id TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_contracts_lead   ON contracts(lead_id);
    CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
  `);

  // 存量库迁移：schedule_items 补投放置放列（新库已含在上方建表语句外，统一走 ALTER 兜底）
  const cols = (d.prepare('PRAGMA table_info(schedule_items)').all() as { name: string }[]).map(
    (c) => c.name
  );
  if (!cols.includes('published_url')) {
    d.exec('ALTER TABLE schedule_items ADD COLUMN published_url TEXT');
  }
  if (!cols.includes('channel_account_id')) {
    d.exec('ALTER TABLE schedule_items ADD COLUMN channel_account_id TEXT');
  }

  // 存量库迁移：tickets 补新增的平铺字段（2026-09 第二阶段加）
  const tcols = (d.prepare('PRAGMA table_info(tickets)').all() as { name: string }[]).map(
    (c) => c.name
  );
  const ticketAlters: Array<[string, string]> = [
    ['reception_scheme_confirmed', 'INTEGER NOT NULL DEFAULT 0'],
    ['reception_scheme_notes', 'TEXT NOT NULL DEFAULT ""'],
    ['design_requirements', 'TEXT NOT NULL DEFAULT ""'],
    ['design_cycle', 'TEXT NOT NULL DEFAULT ""'],
    ['measurement_address', 'TEXT NOT NULL DEFAULT ""'],
    ['measurement_person', 'TEXT NOT NULL DEFAULT ""'],
    ['appointment_type', 'TEXT'],
    ['contact_person', 'TEXT'],
    ['communication_notes', 'TEXT'],
    ['demand_preference', 'TEXT'],
    ['budget', 'REAL'],
    ['grade_reason', 'TEXT'],
    ['service_content', 'TEXT'],
    ['experience_feedback', 'TEXT'],
    ['preliminary_demand', 'TEXT'],
    ['scheme_files', 'TEXT NOT NULL DEFAULT "[]"'],
    ['signed_confirmation_url', 'TEXT'],
    ['requirement_list', 'TEXT'],
    ['requirement_list_url', 'TEXT'],
    ['execution_time', 'TEXT'],
    ['execution_standard', 'TEXT'],
    ['actual_execution_time', 'TEXT'],
    ['exposure_count', 'INTEGER'],
    ['engagement_count', 'INTEGER'],
    ['lead_count', 'INTEGER'],
    ['ops_schedule_id', 'TEXT'],
    ['ops_stage', 'TEXT'],
  ];
  for (const [col, def] of ticketAlters) {
    if (!tcols.includes(col)) {
      d.exec(`ALTER TABLE tickets ADD COLUMN ${col} ${def}`);
    }
  }

  // 首次启动时插入默认 content_plans 记录
  const existing = d.prepare('SELECT COUNT(*) AS c FROM content_plans').get().c;
  if (existing === 0) {
    const now = new Date().toISOString();
    const insert = d.prepare(`
      INSERT INTO content_plans (platform, weekly_target, directions, updated_at)
      VALUES (@platform, @weeklyTarget, @directions, @updatedAt)
    `);
    const defaults = [
      { platform: 'TikTok', directions: ['陶瓷装修案例', '产品实测', '装修避坑', '优惠活动'] },
      { platform: 'WeChatChannels', directions: ['本地装修案例', '瓷砖铺贴效果', '产品质感实测', '线上专属优惠'] },
      { platform: 'OfficialAccount', directions: ['陶瓷装修知识', '产品解读', '门店活动', '客户案例复盘'] },
    ];
    const tx = d.transaction((rows: typeof defaults) => {
      for (const r of rows) {
        insert.run({
          platform: r.platform,
          weeklyTarget: 2,
          directions: JSON.stringify(r.directions),
          updatedAt: now,
        });
      }
    });
    tx(defaults);
  }

  // 存量库迁移：leads 表 CHECK 约束补 'Converted' 状态
  // 注：CHECK 约束无法用 ALTER 修改，只能重建表；判定依据是建表 SQL 里是否已含 'Converted'
  const leadsSql = (d.prepare("SELECT sql FROM sqlite_master WHERE name='leads'").get() as { sql: string } | undefined)?.sql ?? '';
  if (leadsSql && !leadsSql.includes('Converted')) {
    // 上一次迁移若中途失败会残留 leads_migrate，先清掉再重建，避免复用脏表
    d.exec('DROP TABLE IF EXISTS leads_migrate');
    // 整段放进事务：中途异常自动回滚，不会出现「旧表已删、新表未改名」的丢表状态
    const migrateLeads = d.transaction(() => {
      d.exec(`
      CREATE TABLE IF NOT EXISTS leads_migrate (
        id                    TEXT PRIMARY KEY,
        name                  TEXT NOT NULL,
        phone                 TEXT NOT NULL DEFAULT '',
        source                TEXT NOT NULL,
        grade                 TEXT NOT NULL CHECK (grade IN ('A','B','C')) DEFAULT 'B',
        demand                TEXT NOT NULL DEFAULT '',
        budget                REAL NOT NULL DEFAULT 0,
        status                TEXT NOT NULL CHECK (status IN ('Following','Valid','Invalid','Appointed','Converted')) DEFAULT 'Valid',
        next_follow_up        TEXT NOT NULL DEFAULT '',
        follow_up_count       INTEGER NOT NULL DEFAULT 0,
        follow_up_history     TEXT NOT NULL DEFAULT '[]',
        is_customer_created   INTEGER NOT NULL DEFAULT 0,
        from_capture_id       TEXT,
        initial_score          INTEGER NOT NULL DEFAULT 0,
        suggested_reply       TEXT NOT NULL DEFAULT '',
        created_at            TEXT NOT NULL,
        updated_at            TEXT NOT NULL
      );
      INSERT INTO leads_migrate SELECT * FROM leads;
      DROP TABLE leads;
      ALTER TABLE leads_migrate RENAME TO leads;
      CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads(status);
      CREATE INDEX IF NOT EXISTS idx_leads_source  ON leads(source);
      CREATE INDEX IF NOT EXISTS idx_leads_capture ON leads(from_capture_id);
    `);
    });
    migrateLeads();
  }

  // 记录 schema 版本：全部迁移均「按列 / 约束存在性探测」执行且幂等，
  // 因此不按版本号跳过迁移 —— 存量库 user_version 为 0，按版本跳过会漏迁移
  d.pragma(`user_version = ${SCHEMA_VERSION}`);
}

// ---------- Schedule Items ----------

export function scheduleList(query: ScheduleQuery = {}): ScheduleItemRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (query.fromDate) {
    clauses.push('date >= @fromDate');
    params.fromDate = query.fromDate;
  }
  if (query.toDate) {
    clauses.push('date <= @toDate');
    params.toDate = query.toDate;
  }
  if (query.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (query.platform) {
    clauses.push('platform = @platform');
    params.platform = query.platform;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(
    `SELECT id, date, platform, title, type, status, time, content,
            exposure, clicks, leads_captured AS leadsCaptured,
            published_at AS publishedAt, published_url AS publishedUrl,
            channel_account_id AS channelAccountId,
            created_at AS createdAt, updated_at AS updatedAt
     FROM schedule_items ${where}
     ORDER BY date ASC, time ASC`
  ).all(params);

  return rows as ScheduleItemRow[];
}

export function scheduleGet(id: string): ScheduleItemRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT id, date, platform, title, type, status, time, content,
            exposure, clicks, leads_captured AS leadsCaptured,
            published_at AS publishedAt, published_url AS publishedUrl,
            channel_account_id AS channelAccountId,
            created_at AS createdAt, updated_at AS updatedAt
     FROM schedule_items WHERE id = ?`
  ).get(id);
  return (row as ScheduleItemRow) ?? null;
}

export interface ScheduleInsert {
  id: string;
  date: string;
  platform: ScheduleItemRow['platform'];
  title: string;
  type: ScheduleItemRow['type'];
  status: 'Planned' | 'Published';
  time?: string | null;
  content?: string | null;
  exposure?: number;
  clicks?: number;
  leadsCaptured?: number;
  publishedAt?: string | null;
  publishedUrl?: string | null;
  channelAccountId?: string | null;
}

export function scheduleAdd(item: ScheduleInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO schedule_items
      (id, date, platform, title, type, status, time, content,
       exposure, clicks, leads_captured, published_at, published_url, channel_account_id,
       created_at, updated_at)
    VALUES
      (@id, @date, @platform, @title, @type, @status, @time, @content,
       @exposure, @clicks, @leadsCaptured, @publishedAt, @publishedUrl, @channelAccountId,
       @createdAt, @updatedAt)
  `).run({
    id: item.id,
    date: item.date,
    platform: item.platform,
    title: item.title,
    type: item.type,
    status: item.status,
    time: item.time ?? null,
    content: item.content ?? null,
    exposure: item.exposure ?? 0,
    clicks: item.clicks ?? 0,
    leadsCaptured: item.leadsCaptured ?? 0,
    publishedAt: item.publishedAt ?? null,
    publishedUrl: item.publishedUrl ?? null,
    channelAccountId: item.channelAccountId ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return item.id;
}

export function scheduleUpdate(id: string, patch: Partial<ScheduleInsert>): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const map: Record<string, string> = {
    date: 'date',
    platform: 'platform',
    title: 'title',
    type: 'type',
    status: 'status',
    time: 'time',
    content: 'content',
    exposure: 'exposure',
    clicks: 'clicks',
    leadsCaptured: 'leads_captured',
    publishedAt: 'published_at',
    publishedUrl: 'published_url',
    channelAccountId: 'channel_account_id',
  };

  for (const [key, sqlCol] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${sqlCol} = @${key}`);
      params[key] = (patch as Record<string, unknown>)[key] ?? null;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE schedule_items SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function scheduleRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM schedule_items WHERE id = ?').run(id);
}

export function scheduleClear(): void {
  const d = getDb();
  d.exec('DELETE FROM schedule_items');
}

// ---------- Content Plans ----------

export function planList(): ContentPlanRow[] {
  const d = getDb();
  const rows = d.prepare(
    `SELECT platform, weekly_target AS weeklyTarget, directions, updated_at AS updatedAt
     FROM content_plans`
  ).all();
  return rows as ContentPlanRow[];
}

export function planUpdate(platform: string, weeklyTarget: number, directions: string[]): void {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO content_plans (platform, weekly_target, directions, updated_at)
    VALUES (@platform, @weeklyTarget, @directions, @updatedAt)
    ON CONFLICT(platform) DO UPDATE SET
      weekly_target = excluded.weekly_target,
      directions    = excluded.directions,
      updated_at    = excluded.updated_at
  `).run({
    platform,
    weeklyTarget,
    directions: JSON.stringify(directions),
    updatedAt: now,
  });
}

// ---------- Ops Plan (AI 飞轮) ----------

export function opsPlanGet(weekStart: string): OpsPlanRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT week_start AS weekStart, theme, theme_description AS themeDescription,
            platform_plans AS platformPlans, generated_at AS generatedAt,
            based_on_review AS basedOnReview
     FROM ops_plans WHERE week_start = ?`
  ).get(weekStart);
  return (row as OpsPlanRow) ?? null;
}

export function opsPlanSave(row: OpsPlanRow): void {
  const d = getDb();
  d.prepare(`
    INSERT INTO ops_plans
      (week_start, theme, theme_description, platform_plans, generated_at, based_on_review)
    VALUES
      (@weekStart, @theme, @themeDescription, @platformPlans, @generatedAt, @basedOnReview)
    ON CONFLICT(week_start) DO UPDATE SET
      theme              = excluded.theme,
      theme_description  = excluded.theme_description,
      platform_plans     = excluded.platform_plans,
      generated_at       = excluded.generated_at,
      based_on_review    = excluded.based_on_review
  `).run(row);
}

// ---------- Ticket Logs ----------

export function ticketLogList(limit = 50): TicketLogRow[] {
  const d = getDb();
  return d.prepare(
    'SELECT id, title, platform, at FROM ticket_logs ORDER BY at DESC LIMIT ?'
  ).all(limit) as TicketLogRow[];
}

export function ticketLogAdd(id: string, title: string, platform: string, at: string): void {
  const d = getDb();
  d.prepare(`
    INSERT INTO ticket_logs (id, title, platform, at)
    VALUES (?, ?, ?, ?)
  `).run(id, title, platform, at);
}

export function ticketLogClear(): void {
  const d = getDb();
  d.exec('DELETE FROM ticket_logs');
}

/* ------------------------------ Leads ------------------------------ */

export interface LeadRow {
  id: string;
  name: string;
  phone: string;
  source: string;
  grade: 'A' | 'B' | 'C';
  demand: string;
  budget: number;
  status: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp: string;
  followUpCount: number;
  followUpHistory: Array<{
    date: string;
    content: string;
    user: string;
    nextFollowUp?: string;
  }>;
  isCustomerCreated: boolean;
  fromCaptureId?: string | null;
  initialScore: number;
  suggestedReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadInsert {
  id: string;
  name: string;
  phone?: string;
  source: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  fromCaptureId?: string | null;
  initialScore?: number;
  suggestedReply?: string;
  /** 迁移存量时保留原始创建时间；不填则当前时间 */
  createdAt?: string;
}

export interface LeadPatch {
  name?: string;
  phone?: string;
  source?: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  followUpCount?: number;
  followUpHistory?: LeadRow['followUpHistory'];
  isCustomerCreated?: boolean;
  initialScore?: number;
  suggestedReply?: string;
}

export function leadList(query: {
  status?: LeadRow['status'];
  source?: string;
  keyword?: string;
} = {}): LeadRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (query.source) {
    clauses.push('source = @source');
    params.source = query.source;
  }
  if (query.keyword) {
    clauses.push('(name LIKE @kw OR phone LIKE @kw OR demand LIKE @kw)');
    params.kw = `%${query.keyword}%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads ${where}
     ORDER BY created_at DESC`
  ).all(params) as Array<Record<string, unknown>>;

  const mapped = rows.map((r) => ({
    ...r,
    followUpHistory: safeParse((r.followUpHistory as string) ?? '[]', []),
    isCustomerCreated: Boolean(r.isCustomerCreated),
  }));
  return mapped as unknown as LeadRow[];
}

export function leadGet(id: string): LeadRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads WHERE id = ?`
  ).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    ...row,
    followUpHistory: safeParse((row.followUpHistory as string) ?? '[]', []),
    isCustomerCreated: Boolean(row.isCustomerCreated),
  } as unknown as LeadRow;
}

export function leadBatchInsert(items: LeadInsert[]): string[] {
  const d = getDb();
  const now = new Date().toISOString();
  const stmt = d.prepare(`
    INSERT OR IGNORE INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply,
       @createdAt, @updatedAt)
  `);
  const tx = d.transaction((rows: LeadInsert[]) => {
    for (const r of rows) {
      stmt.run({
        id: r.id,
        name: r.name,
        phone: r.phone ?? '',
        source: r.source,
        grade: r.grade ?? 'B',
        demand: r.demand ?? '',
        budget: r.budget ?? 0,
        status: r.status ?? 'Valid',
        nextFollowUp: r.nextFollowUp ?? '',
        fromCaptureId: r.fromCaptureId ?? null,
        initialScore: r.initialScore ?? 0,
        suggestedReply: r.suggestedReply ?? '',
        createdAt: r.createdAt ?? now,
        updatedAt: now,
      });
    }
  });
  tx(items);
  return items.map((i) => i.id);
}

export function leadUpsert(item: LeadInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply,
       @createdAt, @updatedAt)
    ON CONFLICT(id) DO UPDATE SET
      name        = excluded.name,
      phone       = excluded.phone,
      demand      = excluded.demand,
      updated_at  = excluded.updated_at
  `).run({
    id: item.id,
    name: item.name,
    phone: item.phone ?? '',
    source: item.source,
    grade: item.grade ?? 'B',
    demand: item.demand ?? '',
    budget: item.budget ?? 0,
    status: item.status ?? 'Valid',
    nextFollowUp: item.nextFollowUp ?? '',
    fromCaptureId: item.fromCaptureId ?? null,
    initialScore: item.initialScore ?? 0,
    suggestedReply: item.suggestedReply ?? '',
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  return item.id;
}

export function leadUpdate(id: string, patch: LeadPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const map: Record<string, { col: string; json?: boolean }> = {
    name: { col: 'name' },
    phone: { col: 'phone' },
    grade: { col: 'grade' },
    demand: { col: 'demand' },
    budget: { col: 'budget' },
    status: { col: 'status' },
    nextFollowUp: { col: 'next_follow_up' },
    followUpCount: { col: 'follow_up_count' },
    followUpHistory: { col: 'follow_up_history', json: true },
    isCustomerCreated: { col: 'is_customer_created' },
    initialScore: { col: 'initial_score' },
    suggestedReply: { col: 'suggested_reply' },
  };

  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE leads SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function leadRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM leads WHERE id = ?').run(id);
}

export function leadClear(): void {
  const d = getDb();
  d.exec('DELETE FROM leads');
}

/** 调试/迁移用：返回 leads 表当前记录数 */
export function leadCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM leads').get() as { c: number }).c;
}

/* ------------------------------ Tickets ------------------------------ */

/**
 * 工单枚举与状态历史条目：唯一定义在 `electron/shared/contract.ts`，
 * 此处 import 后原样 re-export，禁止在主进程再维护一份平行定义。
 */
import type {
  TicketType,
  TicketStatus,
  TicketStatusHistoryEntry,
} from '../shared/contract';

export type { TicketType, TicketStatus, TicketStatusHistoryEntry };

/** 工单在主进程的完整行记录（已 JSON 反序列化） */
export interface TicketRow {
  id: string;
  type: TicketType;
  status: TicketStatus;
  leadId: string | null;
  customerName: string;
  customerPhone: string;
  assignedTo: string;
  appointmentTime: string;
  appointmentLocation: string;
  dueDate: string;
  leadGrade: string | null;
  statusHistory: TicketStatusHistoryEntry[];
  attachments: unknown[];
  relatedTicketIds: string[];
  receptionSchemeConfirmed: boolean;
  receptionSchemeNotes: string;
  receptionDeepDemands: Record<string, unknown>;
  designRequirements: string;
  designCycle: string;
  designFiles: Record<string, unknown>;
  measurementAddress: string;
  measurementPerson: string;
  measurementData: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles: unknown[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt: string;
  updatedAt: string;
}

export interface TicketInsert {
  id?: string;
  type: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt?: string;
}

export interface TicketPatch {
  type?: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName?: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
}

function parseTicketRow(raw: Record<string, unknown>): TicketRow {
  const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
  return {
    id: raw.id as string,
    type: raw.type as TicketType,
    status: raw.status as TicketStatus,
    leadId: (raw.lead_id ?? null) as string | null,
    customerName: (raw.customer_name as string) ?? '',
    customerPhone: (raw.customer_phone as string) ?? '',
    assignedTo: (raw.assigned_to as string) ?? '',
    appointmentTime: (raw.appointment_time as string) ?? '',
    appointmentLocation: (raw.appointment_location as string) ?? '',
    dueDate: (raw.due_date as string) ?? '',
    leadGrade: (raw.lead_grade ?? null) as string | null,
    statusHistory: safeParse((raw.status_history as string) ?? '[]', []),
    attachments: safeParse((raw.attachments as string) ?? '[]', []),
    relatedTicketIds: safeParse((raw.related_ticket_ids as string) ?? '[]', []),
    receptionSchemeConfirmed: Boolean(raw.reception_scheme_confirmed),
    receptionSchemeNotes: (raw.reception_scheme_notes as string) ?? '',
    receptionDeepDemands: safeParse((raw.reception_deep_demands as string) ?? '{}', {}),
    designRequirements: (raw.design_requirements as string) ?? '',
    designCycle: (raw.design_cycle as string) ?? '',
    designFiles: safeParse((raw.design_files as string) ?? '{}', {}),
    measurementAddress: (raw.measurement_address as string) ?? '',
    measurementPerson: (raw.measurement_person as string) ?? '',
    measurementData: safeParse((raw.measurement_data as string) ?? '{}', {}),
    appointmentType: raw.appointment_type as string | undefined,
    contactPerson: raw.contact_person as string | undefined,
    communicationNotes: raw.communication_notes as string | undefined,
    demandPreference: raw.demand_preference as string | undefined,
    budget: num(raw.budget),
    gradeReason: raw.grade_reason as string | undefined,
    serviceContent: raw.service_content as string | undefined,
    experienceFeedback: raw.experience_feedback as string | undefined,
    preliminaryDemand: raw.preliminary_demand as string | undefined,
    schemeFiles: safeParse((raw.scheme_files as string) ?? '[]', []),
    signedConfirmationUrl: raw.signed_confirmation_url as string | undefined,
    requirementList: raw.requirement_list as string | undefined,
    requirementListUrl: raw.requirement_list_url as string | undefined,
    executionTime: raw.execution_time as string | undefined,
    executionStandard: raw.execution_standard as string | undefined,
    actualExecutionTime: raw.actual_execution_time as string | undefined,
    exposureCount: num(raw.exposure_count),
    engagementCount: num(raw.engagement_count),
    leadCount: num(raw.lead_count),
    opsScheduleId: (raw.ops_schedule_id as string) ?? undefined,
    opsStage: (raw.ops_stage as TicketRow['opsStage']) ?? undefined,
    createdAt: raw.created_at as string,
    updatedAt: raw.updated_at as string,
  };
}

const TICKET_SELECT = `
  SELECT id, type, status, lead_id, customer_name, customer_phone, assigned_to,
         appointment_time, appointment_location, due_date, lead_grade,
         status_history, attachments, related_ticket_ids,
         reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
         design_requirements, design_cycle, design_files,
         measurement_address, measurement_person, measurement_data,
         appointment_type, contact_person, communication_notes, demand_preference,
         budget, grade_reason, service_content, experience_feedback, preliminary_demand,
         scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
         execution_time, execution_standard, actual_execution_time,
         exposure_count, engagement_count, lead_count,
         ops_schedule_id, ops_stage,
         created_at, updated_at
  FROM tickets
`;

export function ticketList(query: {
  status?: TicketStatus;
  type?: TicketType;
  leadId?: string;
  excludeLeadFollowUp?: boolean;
  dueDate?: string;
} = {}): TicketRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.type)   { clauses.push('type = @type');     params.type = query.type; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  if (query.excludeLeadFollowUp) { clauses.push("type != 'LeadFollowUp'"); }
  if (query.dueDate) { clauses.push('due_date = @dueDate'); params.dueDate = query.dueDate; }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${TICKET_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseTicketRow);
}

export function ticketGet(id: string): TicketRow | null {
  const d = getDb();
  const row = d.prepare(`${TICKET_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseTicketRow(row as Record<string, unknown>);
}

export function ticketInsert(item: TicketInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  const id = item.id ?? `S${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const statusHistory = item.statusHistory ?? [
    { status: (item.status ?? 'Pending') as TicketStatus, updatedAt: now, updatedBy: '系统' },
  ];

  d.prepare(`
    INSERT INTO tickets
      (id, type, status, lead_id, customer_name, customer_phone, assigned_to,
       appointment_time, appointment_location, due_date, lead_grade,
       status_history, attachments, related_ticket_ids,
       reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
       design_requirements, design_cycle, design_files,
       measurement_address, measurement_person, measurement_data,
       appointment_type, contact_person, communication_notes, demand_preference,
       budget, grade_reason, service_content, experience_feedback, preliminary_demand,
       scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
       execution_time, execution_standard, actual_execution_time,
       exposure_count, engagement_count, lead_count,
       ops_schedule_id, ops_stage,
       created_at, updated_at)
    VALUES
      (@id, @type, @status, @leadId, @customerName, @customerPhone, @assignedTo,
       @appointmentTime, @appointmentLocation, @dueDate, @leadGrade,
       @statusHistory, @attachments, @relatedTicketIds,
       @receptionSchemeConfirmed, @receptionSchemeNotes, @receptionDeepDemands,
       @designRequirements, @designCycle, @designFiles,
       @measurementAddress, @measurementPerson, @measurementData,
       @appointmentType, @contactPerson, @communicationNotes, @demandPreference,
       @budget, @gradeReason, @serviceContent, @experienceFeedback, @preliminaryDemand,
       @schemeFiles, @signedConfirmationUrl, @requirementList, @requirementListUrl,
       @executionTime, @executionStandard, @actualExecutionTime,
       @exposureCount, @engagementCount, @leadCount,
       @opsScheduleId, @opsStage,
       @createdAt, @updatedAt)
  `).run({
    id, type: item.type, status: item.status ?? 'Pending',
    leadId: item.leadId ?? null,
    customerName: item.customerName, customerPhone: item.customerPhone ?? '',
    assignedTo: item.assignedTo ?? '',
    appointmentTime: item.appointmentTime ?? '', appointmentLocation: item.appointmentLocation ?? '',
    dueDate: item.dueDate ?? '', leadGrade: item.leadGrade ?? null,
    statusHistory: JSON.stringify(statusHistory),
    attachments: JSON.stringify(item.attachments ?? []),
    relatedTicketIds: JSON.stringify(item.relatedTicketIds ?? []),
    receptionSchemeConfirmed: item.receptionSchemeConfirmed ? 1 : 0,
    receptionSchemeNotes: item.receptionSchemeNotes ?? '',
    receptionDeepDemands: JSON.stringify(item.receptionDeepDemands ?? {}),
    designRequirements: item.designRequirements ?? '',
    designCycle: item.designCycle ?? '',
    designFiles: JSON.stringify(item.designFiles ?? {}),
    measurementAddress: item.measurementAddress ?? '',
    measurementPerson: item.measurementPerson ?? '',
    measurementData: JSON.stringify(item.measurementData ?? {}),
    appointmentType: item.appointmentType, contactPerson: item.contactPerson,
    communicationNotes: item.communicationNotes, demandPreference: item.demandPreference,
    budget: item.budget, gradeReason: item.gradeReason,
    serviceContent: item.serviceContent, experienceFeedback: item.experienceFeedback,
    preliminaryDemand: item.preliminaryDemand,
    schemeFiles: JSON.stringify(item.schemeFiles ?? []),
    signedConfirmationUrl: item.signedConfirmationUrl,
    requirementList: item.requirementList, requirementListUrl: item.requirementListUrl,
    executionTime: item.executionTime, executionStandard: item.executionStandard,
    actualExecutionTime: item.actualExecutionTime,
    exposureCount: item.exposureCount, engagementCount: item.engagementCount, leadCount: item.leadCount,
    opsScheduleId: item.opsScheduleId ?? null, opsStage: item.opsStage ?? null,
    createdAt: item.createdAt ?? now, updatedAt: now,
  });
  return id;
}

export function ticketUpdate(id: string, patch: TicketPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const jsonFields = new Set([
    'statusHistory', 'attachments', 'relatedTicketIds',
    'receptionDeepDemands', 'designFiles', 'measurementData', 'schemeFiles',
  ]);
  const boolFields = new Set(['receptionSchemeConfirmed']);

  const colMap: Record<string, string> = {
    type: 'type', status: 'status', leadId: 'lead_id',
    customerName: 'customer_name', customerPhone: 'customer_phone',
    assignedTo: 'assigned_to', appointmentTime: 'appointment_time',
    appointmentLocation: 'appointment_location', dueDate: 'due_date',
    leadGrade: 'lead_grade',
    statusHistory: 'status_history', attachments: 'attachments',
    relatedTicketIds: 'related_ticket_ids',
    receptionSchemeConfirmed: 'reception_scheme_confirmed',
    receptionSchemeNotes: 'reception_scheme_notes',
    receptionDeepDemands: 'reception_deep_demands',
    designRequirements: 'design_requirements', designCycle: 'design_cycle',
    designFiles: 'design_files',
    measurementAddress: 'measurement_address', measurementPerson: 'measurement_person',
    measurementData: 'measurement_data',
    appointmentType: 'appointment_type', contactPerson: 'contact_person',
    communicationNotes: 'communication_notes', demandPreference: 'demand_preference',
    budget: 'budget', gradeReason: 'grade_reason',
    serviceContent: 'service_content', experienceFeedback: 'experience_feedback',
    preliminaryDemand: 'preliminary_demand',
    schemeFiles: 'scheme_files',
    signedConfirmationUrl: 'signed_confirmation_url',
    requirementList: 'requirement_list', requirementListUrl: 'requirement_list_url',
    executionTime: 'execution_time', executionStandard: 'execution_standard',
    actualExecutionTime: 'actual_execution_time',
    exposureCount: 'exposure_count', engagementCount: 'engagement_count', leadCount: 'lead_count',
    opsScheduleId: 'ops_schedule_id', opsStage: 'ops_stage',
  };

  for (const [key, col] of Object.entries(colMap)) {
    if (key in patch) {
      fields.push(`${col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      if (jsonFields.has(key)) params[key] = JSON.stringify(v ?? []);
      else if (boolFields.has(key)) params[key] = v ? 1 : 0;
      else params[key] = v;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE tickets SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function ticketRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM tickets WHERE id = ?').run(id);
}

export function ticketClear(): void {
  const d = getDb();
  d.exec('DELETE FROM tickets');
}

export function ticketCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM tickets').get() as { c: number }).c;
}

/**
 * 状态推进 + 自动生成后续工单
 *
 * @returns 推进后的工单行 + 如触发了后续工单生成则附上 nextTicket
 */
export interface TicketAdvanceResult {
  ticket: TicketRow;
  nextTicket: TicketRow | null;
}

export function ticketAdvance(
  id: string,
  newStatus: TicketStatus,
  operator = '我',
  notes?: string,
  /** 额外 patch（比如 receptionDeepDemands 等字段在状态推进时一起更新） */
  extraPatch?: TicketPatch
): TicketAdvanceResult {
  const d = getDb();
  const now = new Date().toISOString();
  const current = ticketGet(id);
  if (!current) throw new Error(`ticket ${id} not found`);

  // 状态机守卫：流转规则以 electron/shared/ticket-flow.ts 为唯一来源
  if (!canAdvanceTicket(current.type, current.status, newStatus)) {
    throw new Error(
      `非法状态流转：${current.type} 工单 ${id} 不能从 ${current.status} 推进到 ${newStatus}`
    );
  }

  const newHistory: TicketStatusHistoryEntry[] = [
    ...current.statusHistory,
    { status: newStatus, updatedAt: now, updatedBy: operator, notes },
  ];

  // 更新当前工单
  const mergedPatch: TicketPatch = {
    ...extraPatch,
    status: newStatus,
    statusHistory: newHistory,
  };
  ticketUpdate(id, mergedPatch);

  let nextTicket: TicketRow | null = null;

  // 自动 workflow：只在变成 Completed 时触发
  // 运营执行工单（本机自用待办）不向下派生工单，由完成状态直接驱动排期状态
  if (newStatus === 'Completed' && current.type !== 'OperationalExecution') {
    const next = TICKET_NEXT_TYPE[current.type];
    if (next) {
      const nextId = ticketInsert({
        type: next.type,
        status: 'Pending',
        leadId: current.leadId ?? undefined,
        customerName: current.customerName,
        customerPhone: current.customerPhone,
        assignedTo: next.assignee,
        leadGrade: current.leadGrade,
        appointmentTime: current.appointmentTime,
        appointmentLocation: current.appointmentLocation,
        relatedTicketIds: [current.id],
        statusHistory: [
          {
            status: 'Pending',
            updatedAt: now,
            updatedBy: '我',
            notes: `由 ${current.id}（${current.type}）完成后自动生成`,
          },
        ],
      });
      nextTicket = ticketGet(nextId);
    }
  }

  return {
    ticket: ticketGet(id)!,
    nextTicket,
  };
}

function safeParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/* ------------------------------ Contracts ------------------------------ */

export interface ContractRow {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items: string[];
  cdsDeliveryId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractInsert {
  id?: string;
  leadId: string;
  customerName: string;
  amount?: number;
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items?: string[];
  cdsDeliveryId?: string | null;
  createdAt?: string;
}

export interface ContractPatch {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items?: string[];
  cdsDeliveryId?: string | null;
}

const CONTRACT_SELECT = `
  SELECT id, lead_id AS leadId, customer_name AS customerName, amount, status,
         items, cds_delivery_id AS cdsDeliveryId,
         created_at AS createdAt, updated_at AS updatedAt
  FROM contracts
`;

function parseContractRow(raw: Record<string, unknown>): ContractRow {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    customerName: raw.customerName as string,
    amount: Number(raw.amount ?? 0),
    status: raw.status as ContractRow['status'],
    items: safeParse((raw.items as string) ?? '[]', []),
    cdsDeliveryId: (raw.cdsDeliveryId ?? null) as string | null,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export function contractList(query: { status?: ContractRow['status']; leadId?: string } = {}): ContractRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${CONTRACT_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseContractRow);
}

export function contractGet(id: string): ContractRow | null {
  const d = getDb();
  const row = d.prepare(`${CONTRACT_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseContractRow(row as Record<string, unknown>);
}

export function contractInsert(item: ContractInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  const id = item.id ?? `CON-${Date.now().toString(36).toUpperCase()}`;
  d.prepare(`
    INSERT INTO contracts
      (id, lead_id, customer_name, amount, status, items, cds_delivery_id, created_at, updated_at)
    VALUES
      (@id, @leadId, @customerName, @amount, @status, @items, @cdsDeliveryId, @createdAt, @updatedAt)
  `).run({
    id,
    leadId: item.leadId,
    customerName: item.customerName,
    amount: item.amount ?? 0,
    status: item.status ?? 'Quoted',
    items: JSON.stringify(item.items ?? []),
    cdsDeliveryId: item.cdsDeliveryId ?? null,
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  return id;
}

export function contractUpdate(id: string, patch: ContractPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };
  const map: Record<string, { col: string; json?: boolean }> = {
    leadId: { col: 'lead_id' },
    customerName: { col: 'customer_name' },
    amount: { col: 'amount' },
    status: { col: 'status' },
    items: { col: 'items', json: true },
    cdsDeliveryId: { col: 'cds_delivery_id' },
  };
  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }
  if (fields.length === 0) return;
  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();
  d.prepare(`UPDATE contracts SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function contractRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM contracts WHERE id = ?').run(id);
}

export function contractClear(): void {
  const d = getDb();
  d.exec('DELETE FROM contracts');
}

export function contractCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM contracts').get() as { c: number }).c;
}

// ---------- 数据库文件路径（调试用） ----------

export function getDbPath(): string {
  const userDataPath = app.getPath('userData');
  return path.join(userDataPath, 'ops.db');
}
