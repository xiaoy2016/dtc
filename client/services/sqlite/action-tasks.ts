/**
 * SQLite 数据层 —— 用户行动任务域（v17.8 Skill 飞轮闭环）：
 * WorkBuddy 写入任务，用户在执行台收到并改状态；与 MCP zhike_*action_task 工具同表同源。
 * 审计走 audit_log（action=update_action_task，actor=user）。
 */

import { randomUUID } from 'node:crypto';
import { getDb } from './connection';
import { logEvent } from '../log/logger';
import { recordAudit } from './audit';
import { backfillStrategyStep } from '../../shared/lead/flywheel-backfill';
import type { ActionTask, ActionTaskStatus } from '../../shared/contract/action-task';

const COLS = `id, campaign_id, lead_id, comment_lead_id, strategy_step_index, title, instruction,
  channel, status, priority, source_snapshot_id, created_by, assigned_to, due_at,
  created_at, updated_at, completed_at, result, feedback`;

function mapRow(r: Record<string, any>): ActionTask {
  return {
    id: r.id,
    campaignId: r.campaign_id ?? '',
    leadId: r.lead_id ?? '',
    commentLeadId: r.comment_lead_id ?? '',
    strategyStepIndex: Number(r.strategy_step_index ?? -1),
    title: r.title,
    instruction: r.instruction ?? '',
    channel: r.channel ?? '',
    status: r.status,
    priority: r.priority,
    sourceSnapshotId: r.source_snapshot_id ?? '',
    createdBy: r.created_by ?? 'workbuddy',
    assignedTo: r.assigned_to ?? 'user',
    dueAt: r.due_at ?? '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at ?? '',
    result: r.result ?? '',
    feedback: r.feedback ?? '',
  };
}

/** 列出行动任务（新任务在前） */
export function actionTaskList(query: {
  status?: ActionTaskStatus;
  campaignId?: string;
  leadId?: string;
  limit?: number;
} = {}): ActionTask[] {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (query.status) { clauses.push('status = ?'); params.push(query.status); }
  if (query.campaignId) { clauses.push('campaign_id = ?'); params.push(query.campaignId); }
  if (query.leadId) { clauses.push('lead_id = ?'); params.push(query.leadId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const rows = getDb()
    .prepare(`SELECT ${COLS} FROM action_tasks ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Array<Record<string, any>>;
  return rows.map(mapRow);
}

/**
 * 用户/Agent 更新行动任务状态。
 * 纪律：done/skipped 必须带 result；pending 撤销清空 completed_at/result/feedback。
 * opts.actor/entry：审计操作者与来源入口（IPC 用户执行 actor='user' entry='ui'；
 * Agent 通道传 actor='workbuddy' entry='mcp'；缺省保持 IPC 口径）。
 * 返回值附 strategyStepBackfilled（本次是否回填了策略步骤）。
 */
export function actionTaskUpdate(
  id: string,
  patch: { status: ActionTaskStatus; result?: string; feedback?: string },
  opts: { actor?: string; entry?: string } = {},
): ActionTask & { strategyStepBackfilled: boolean } {
  const d = getDb();
  const row = d.prepare(`SELECT ${COLS} FROM action_tasks WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!row) throw new Error(`行动任务 ${id} 不存在`);
  const status = patch.status;
  if (!['pending', 'in_progress', 'done', 'skipped'].includes(status)) {
    throw new Error(`非法状态 ${status}`);
  }
  const result = String(patch.result ?? '');
  const feedback = String(patch.feedback ?? '');
  if ((status === 'done' || status === 'skipped') && !result.trim()) {
    throw new Error('完成/跳过必须填写执行结果');
  }
  const at = new Date().toISOString();
  const reset = status === 'pending';
  // v18.1 T2：任务状态与策略步骤状态在同事务内联动，避免两套状态机割裂。
  // 若调用方已开事务则复用（不嵌套）；否则自己开并负责提交/回滚。
  const ownsTx = !d.inTransaction;
  let backfilled = false;
  if (ownsTx) d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare(
      `UPDATE action_tasks SET status = ?, updated_at = ?, completed_at = ?, result = ?, feedback = ? WHERE id = ?`
    ).run(
      status, at,
      reset ? '' : (status === 'in_progress' ? '' : at),
      reset ? '' : result,
      reset ? '' : feedback,
      id,
    );
    // row 已是 action_tasks 原行（含 strategy_step_index / lead_id / comment_lead_id）
    const bf = backfillStrategyStep(d, row, status, result, at, 'user');
    backfilled = bf.status !== null;
    d.prepare(
      `INSERT INTO audit_log (id, ts, actor, entry, action, entity_type, entity_id,
         operation_id, confirm_id, before_summary, after_summary, result, error_code)
       VALUES (?, ?, ?, ?, 'update_action_task', 'action_task', ?, '', '', '', ?, 'ok', '')`
    ).run(
      `aud_${randomUUID()}`, at,
      opts.actor ?? 'user', opts.entry ?? 'ui',
      id, `${row.status} → ${status}${backfilled ? ' +策略步骤回填' : ''}`,
    );
    if (ownsTx) d.exec('COMMIT');
  } catch (err) {
    if (ownsTx) d.exec('ROLLBACK');
    throw err;
  }
  // v2 全局日志：任务执行留痕。biz 同时带任务id + 线索id——
  // 「任务是根据线索建的」，按线索id聚合也能查到这次执行（业务链主线，traceId 仅技术辅助）。
  const bizIds = [id, row.lead_id || '', row.comment_lead_id || ''].filter(Boolean).join(',');
  logEvent('INFO', 'DB-TASK', 'actionTaskUpdate', {
    id, from: row.status, to: status, leadId: row.lead_id ?? '', commentLeadId: row.comment_lead_id ?? '',
  }, undefined, undefined, bizIds);
  return {
    ...mapRow(d.prepare(`SELECT ${COLS} FROM action_tasks WHERE id = ?`).get(id) as Record<string, any>),
    strategyStepBackfilled: backfilled,
  };
}

/**
 * 创建行动任务（Agent 通道，v17.8 飞轮闭环）：status 恒为 pending，
 * created_by=workbuddy / assigned_to=user；campaignId 不存在时自动补建意图行
 * （避免游离 id；WorkBuddy 可随后 upsert 补 goal）。
 */
export function actionTaskCreate(input: {
  title: string;
  instruction?: string;
  campaignId?: string;
  leadId?: string;
  commentLeadId?: string;
  strategyStepIndex?: number;
  channel: string;
  priority?: 'high' | 'normal' | 'low';
  sourceSnapshotId?: string;
  dueAt?: string;
}): { taskId: string; created: boolean } {
  const d = getDb();
  const at = new Date().toISOString();
  const id = `act-${randomUUID()}`;
  // v22：campaignId 指向的意图不存在时自动补建
  const campaignId = String(input.campaignId ?? '').trim();
  const tx = d.transaction(() => {
    if (campaignId && !d.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId)) {
      d.prepare(
        `INSERT INTO campaigns (id, name, goal, status, created_by, created_at, updated_at)
         VALUES (?, ?, '', 'active', 'workbuddy', ?, ?)`,
      ).run(campaignId, campaignId, at, at);
    }
    d.prepare(
      `INSERT INTO action_tasks
        (id, campaign_id, lead_id, comment_lead_id, strategy_step_index, title, instruction,
         channel, status, priority, source_snapshot_id, created_by, assigned_to, due_at,
         created_at, updated_at, completed_at, result, feedback)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 'workbuddy', 'user', ?, ?, ?, '', '', '')`
    ).run(
      id, campaignId, String(input.leadId ?? ''), String(input.commentLeadId ?? ''),
      Number.isFinite(Number(input.strategyStepIndex)) ? Number(input.strategyStepIndex) : -1,
      input.title, String(input.instruction ?? ''), input.channel,
      input.priority ?? 'normal',
      String(input.sourceSnapshotId ?? ''), String(input.dueAt ?? ''), at, at,
    );
  });
  tx();
  recordAudit({
    actor: 'agent',
    entry: 'agent',
    action: 'create_action_task',
    entityType: 'action_task',
    entityId: id,
    afterSummary: { title: input.title, channel: input.channel, campaignId },
  });
  return { taskId: id, created: true };
}
