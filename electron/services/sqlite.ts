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

// ---------- 数据库文件路径（调试用） ----------

export function getDbPath(): string {
  const userDataPath = app.getPath('userData');
  return path.join(userDataPath, 'ops.db');
}
