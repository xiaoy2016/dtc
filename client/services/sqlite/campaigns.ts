/**
 * SQLite 数据层 —— 获客意图域（v22 执行台重构）：
 * 一条获客意图 = 一个任务。WorkBuddy 通过 MCP zhike_campaign_upsert 下发
 * 「意图是什么（name）+ 怎么做（goal）」；客户端只记录执行——
 * 行动任务（action_tasks）与采集快照（source_snapshots）都挂在 campaign_id 上。
 * 审计走 audit_log（action=upsert_campaign，actor=workbuddy/user）。
 */

import { randomUUID } from 'node:crypto';
import { getDb } from './connection';
import { recordAudit } from './audit';
import { logEvent } from '../log/logger';
import type { Campaign, CampaignStatus } from '../../shared/contract/campaign';

const COLS = `id, name, goal, status, created_by, created_at, updated_at`;

function mapRow(r: Record<string, any>): Campaign {
  return {
    id: r.id,
    name: r.name,
    goal: r.goal ?? '',
    status: r.status,
    createdBy: r.created_by ?? '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    /** 统计字段（列表查询时聚合；单条 upsert 返回时为 0） */
    actionTotal: Number(r.action_total ?? 0),
    actionDone: Number(r.action_done ?? 0),
    snapshotCount: Number(r.snapshot_count ?? 0),
  };
}

/** 列出获客意图（含执行统计），active 在前、按更新时间倒序 */
export function campaignList(query: { status?: CampaignStatus; limit?: number } = {}): Campaign[] {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (query.status) { clauses.push('c.status = ?'); params.push(query.status); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const rows = getDb()
    .prepare(`
      SELECT c.id, c.name, c.goal, c.status, c.created_by, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM action_tasks a WHERE a.campaign_id = c.id) AS action_total,
        (SELECT COUNT(*) FROM action_tasks a WHERE a.campaign_id = c.id AND a.status = 'done') AS action_done,
        (SELECT COUNT(*) FROM source_snapshots s WHERE s.campaign_id = c.id) AS snapshot_count
      FROM campaigns c ${where}
      ORDER BY CASE c.status WHEN 'active' THEN 0 ELSE 1 END, c.updated_at DESC
      LIMIT ?`)
    .all(...params, limit) as Array<Record<string, any>>;
  return rows.map(mapRow);
}

/** WorkBuddy 下发/更新意图：存在则更新 name/goal/status，不存在则创建 */
export function campaignUpsert(input: {
  id?: string;
  name: string;
  goal?: string;
  status?: CampaignStatus;
  createdBy?: string;
}): Campaign & { isNew: boolean } {
  const d = getDb();
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('意图名称（name）必填');
  const status = input.status ?? 'active';
  if (!['active', 'done', 'archived'].includes(status)) {
    throw new Error(`非法意图状态 ${status}（仅 active/done/archived）`);
  }
  const at = new Date().toISOString();
  let id = input.id?.trim() ?? '';
  const existing = id ? d.prepare(`SELECT ${COLS} FROM campaigns WHERE id = ?`).get(id) as Record<string, any> | undefined : undefined;
  if (existing) {
    d.prepare(`UPDATE campaigns SET name = ?, goal = ?, status = ?, updated_at = ? WHERE id = ?`)
      .run(name, String(input.goal ?? existing.goal ?? ''), status, at, id);
  } else {
    if (!id) id = `cmp-${randomUUID()}`;
    d.prepare(
      `INSERT INTO campaigns (id, name, goal, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, name, String(input.goal ?? ''), status, input.createdBy ?? 'workbuddy', at, at);
  }
  recordAudit({
    action: existing ? 'update' : 'create',
    entityType: 'campaign',
    entityId: id,
    beforeSummary: existing ? { name: existing.name, goal: existing.goal, status: existing.status } : {},
    afterSummary: { name, goal: String(input.goal ?? ''), status },
  });
  logEvent('INFO', 'DB-CAMPAIGN', 'campaignUpsert', {
    id, name, status, isNew: !existing,
  }, undefined, undefined, id);
  const row = d.prepare(`SELECT ${COLS} FROM campaigns WHERE id = ?`).get(id) as Record<string, any>;
  return { ...mapRow(row), isNew: !existing };
}
