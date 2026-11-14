/**
 * SQLite 数据层 —— 线上运营域：排期 / 发布记录 / 内容计划 / AI 飞轮计划 / 任务日志
 */

import { getDb } from './connection';
import type { PublishRecordStatus } from '../../shared/contract';
import { canAdvancePublishRecord } from '../../shared/publish-flow';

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

// ---------- Publish Records（发布明细唯一真值，v0.3） ----------

export interface PublishRecordRow {
  id: string;
  schedule_item_id: string;
  platform: string;
  channel_account_id: string | null;
  mode: string;
  status: string;
  published_at: string | null;
  published_url: string | null;
  fail_reason: string | null;
  created_at: string;
  updated_at: string;
}

type PublishRecordEntity = {
  id: string;
  scheduleItemId: string;
  platform: string;
  channelAccountId: string | null;
  mode: string;
  status: string;
  publishedAt: string | null;
  publishedUrl: string | null;
  failReason: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 行 → 实体映射（发布记录五处齐全之五） */
function toPublishRecord(row: PublishRecordRow): PublishRecordEntity {
  return {
    id: row.id,
    scheduleItemId: row.schedule_item_id,
    platform: row.platform,
    channelAccountId: row.channel_account_id,
    mode: row.mode,
    status: row.status,
    publishedAt: row.published_at,
    publishedUrl: row.published_url,
    failReason: row.fail_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const PUBLISH_RECORD_SELECT = `
  SELECT id, schedule_item_id, platform, channel_account_id, mode, status,
         published_at, published_url, fail_reason, created_at, updated_at
  FROM publish_records
`;

export interface PublishRecordInsert {
  id: string;
  scheduleItemId: string;
  platform: string;
  channelAccountId?: string | null;
  mode: 'api' | 'semi-auto';
}

/** 发布记录列表（可按排期任务过滤，createdAt 倒序） */
export function publishRecordList(itemId?: string): PublishRecordEntity[] {
  const d = getDb();
  const rows = (
    itemId
      ? d.prepare(`${PUBLISH_RECORD_SELECT} WHERE schedule_item_id = ? ORDER BY created_at DESC, id DESC`).all(itemId)
      : d.prepare(`${PUBLISH_RECORD_SELECT} ORDER BY created_at DESC, id DESC`).all()
  ) as PublishRecordRow[];
  return rows.map(toPublishRecord);
}

/** 登记一次投放动作（append-only 插入，状态恒为 Pending 起步） */
export function publishRecordStart(input: PublishRecordInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO publish_records
      (id, schedule_item_id, platform, channel_account_id, mode,
       status, published_at, published_url, fail_reason, created_at, updated_at)
    VALUES
      (@id, @scheduleItemId, @platform, @channelAccountId, @mode,
       'Pending', NULL, NULL, NULL, @createdAt, @updatedAt)
  `).run({
    id: input.id,
    scheduleItemId: input.scheduleItemId,
    platform: input.platform,
    channelAccountId: input.channelAccountId ?? null,
    mode: input.mode,
    createdAt: now,
    updatedAt: now,
  });
  return input.id;
}

/** 状态推进入参（仅 Pending → Published | Failed） */
export interface PublishRecordAdvance {
  status: 'Published' | 'Failed';
  publishedAt?: string;
  publishedUrl?: string;
  failReason?: string;
}

/**
 * 发布记录状态推进（主进程守卫，OP-25 半自动状态机）：
 * - 白名单单向流转定义在 shared/publish-flow.ts（纯函数，主进程/渲染层/测试共用）；
 * - 非法推进抛错拒绝；
 * - 推进为 Published 时聚合推进排期状态（≥1 条 Published 即 Published）。
 */
export function publishRecordAdvance(id: string, patch: PublishRecordAdvance): PublishRecordEntity {
  const d = getDb();
  const row = d.prepare(`${PUBLISH_RECORD_SELECT} WHERE id = ?`).get(id) as
    | PublishRecordRow
    | undefined;
  if (!row) throw new Error(`发布记录不存在：${id}`);
  // 同状态更新（如重试失败刷新失败原因）：跳过状态机校验，只更新附加字段
  const statusChanged = row.status !== patch.status;
  if (statusChanged && !canAdvancePublishRecord(row.status as PublishRecordStatus, patch.status)) {
    throw new Error(`发布记录状态机不允许从 ${row.status} 推进到 ${patch.status}`);
  }

  const now = new Date().toISOString();
  d.prepare(`
    UPDATE publish_records SET
      status = @status,
      published_at = @publishedAt,
      published_url = @publishedUrl,
      fail_reason = @failReason,
      updated_at = @updatedAt
    WHERE id = @id
  `).run({
    id,
    status: patch.status,
    publishedAt: patch.publishedAt ?? null,
    publishedUrl: patch.publishedUrl ?? null,
    failReason: patch.failReason ?? null,
    updatedAt: now,
  });

  // 聚合推进排期状态（排期投放置放列停写，仅维护 status）
  if (patch.status === 'Published' && row.status !== 'Published') {
    d.prepare(`
      UPDATE schedule_items SET status = 'Published', updated_at = @updatedAt
      WHERE id = @itemId AND status != 'Published'
    `).run({ itemId: row.schedule_item_id, updatedAt: now });
  }

  const updated = d.prepare(`${PUBLISH_RECORD_SELECT} WHERE id = ?`).get(id) as PublishRecordRow;
  return toPublishRecord(updated);
}

/** 删除某排期任务名下的全部发布记录（删除排期时级联清理） */
export function publishRecordRemoveByItem(scheduleItemId: string): void {
  getDb().prepare('DELETE FROM publish_records WHERE schedule_item_id = ?').run(scheduleItemId);
}

/** 清空全部发布记录（OP-25：测试数据清理入口，投放中心显式触发） */
export function publishRecordClear(): void {
  getDb().prepare('DELETE FROM publish_records').run();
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

/** 清空 AI 飞轮计划（与「清空数据」联动） */
export function opsPlanClear(): void {
  getDb().prepare('DELETE FROM ops_plans').run();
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
