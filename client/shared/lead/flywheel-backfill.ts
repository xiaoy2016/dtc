/**
 * v18.1 T2 飞轮闭环：行动任务状态 → 跟进策略步骤状态的联动纯逻辑。
 *
 * 背景：任务状态在 action_tasks.status，策略步骤状态在 follow_up_strategy.steps[].status，
 * 两套状态机此前割裂（用户执行台点完成，策略步骤仍 pending）。本模块把「任务完成/撤销→
 * 对应策略步骤回填」收敛为一份纯函数语义，供 IPC / HTTP / stdio 三处共用，避免漂移。
 *
 * 纪律：
 * - 纯逻辑核心 `computeStrategyBackfill` 不碰 db，可单测；
 * - `in_progress` 不触碰策略步骤（只是开始执行，尚无结果）；
 * - done/skipped 写 result + operator；pending 撤销复位并清执行痕迹；
 * - 无挂载线索 / strategyStepIndex<0 / 无有效策略 / 越界 → 返回 null（不改动）。
 */
import { parseFollowUpStrategy, stringifyFollowUpStrategy, updateStrategyStep } from './followup-strategy';
import type { StepExecutionStatus } from '../contract/lead';

export interface BackfillInput {
  /** 当前策略 JSON（TEXT 列原值） */
  strategyRaw: unknown;
  /** 关联策略步骤索引（action_tasks.strategy_step_index，从 0 起；<0 表示未挂） */
  stepIndex: number;
  /** 行动任务目标状态 */
  taskStatus: 'pending' | 'in_progress' | 'done' | 'skipped';
  /** 执行结果（done/skipped 必填） */
  result?: string;
  /** 执行人，默认 user（前端勾选） */
  operator?: string;
  /** 完成时间 ISO（可选，默认调用方注入的 now） */
  doneAt?: string;
  now?: string;
}

export interface BackfillResult {
  /** 回写后的策略 JSON 字符串；null = 本次无需改动 */
  nextRaw: string | null;
  /** 实际回填的步骤状态；null = 未回填 */
  status: StepExecutionStatus | null;
  reason?: string;
}

/**
 * 纯逻辑：计算策略步骤应如何随任务状态回填。不修改任何输入，不碰 db。
 */
export function computeStrategyBackfill(input: BackfillInput): BackfillResult {
  const noChange = (reason: string): BackfillResult => ({ nextRaw: null, status: null, reason });
  if (input.taskStatus === 'in_progress') return noChange('in_progress 不触碰策略步骤');
  if (!Number.isInteger(input.stepIndex) || input.stepIndex < 0) return noChange('未挂载策略步骤');
  const strategy = parseFollowUpStrategy(input.strategyRaw);
  if (!strategy) return noChange('无有效跟进策略');
  const now = input.now ?? new Date().toISOString();
  const target: StepExecutionStatus = input.taskStatus === 'pending' ? 'pending' : input.taskStatus;
  const patch: { status: StepExecutionStatus; result?: string; doneAt?: string; operator?: string } = {
    status: target,
    operator: input.operator ?? 'user',
  };
  if (target !== 'pending') {
    patch.result = input.result ?? '';
    patch.doneAt = input.doneAt ?? now;
  }
  const next = updateStrategyStep(strategy, input.stepIndex, patch, now);
  if (!next) return noChange('stepIndex 越界');
  return { nextRaw: stringifyFollowUpStrategy(next), status: target };
}

/**
 * db 适配执行：在调用方已开启的事务内，读取任务关联线索的策略→回填→写回。
 * db 需实现 prepare(sql).get(...)/run(...)（better-sqlite3 与 node:sqlite 都满足）。
 * 返回本次是否真的改动了策略（供调用方在结果体标注 strategyStepBackfilled）。
 */
export function backfillStrategyStep(
  db: { prepare(sql: string): { get(...p: unknown[]): Record<string, unknown> | undefined; run(...p: unknown[]): unknown } },
  task: { lead_id?: string; comment_lead_id?: string; strategy_step_index?: number | string },
  targetStatus: 'pending' | 'in_progress' | 'done' | 'skipped',
  result: string,
  now: string,
  operator = 'user',
): BackfillResult {
  const leadId = typeof task.lead_id === 'string' ? task.lead_id.trim() : '';
  const commentId = typeof task.comment_lead_id === 'string' ? task.comment_lead_id.trim() : '';
  const stepIndex = Number(task.strategy_step_index ?? -1);
  if (targetStatus === 'in_progress' || stepIndex < 0 || (!leadId && !commentId)) {
    return computeStrategyBackfill({ strategyRaw: null, stepIndex, taskStatus: targetStatus, now });
  }
  const table = leadId ? 'leads' : 'comment_leads';
  const id = leadId || commentId;
  const row = db.prepare(`SELECT follow_up_strategy FROM ${table} WHERE id = ?`).get(id);
  if (!row) return { nextRaw: null, status: null, reason: `${table} ${id} 不存在，跳过回填` };
  const computed = computeStrategyBackfill({
    strategyRaw: row.follow_up_strategy,
    stepIndex,
    taskStatus: targetStatus,
    result,
    operator,
    now,
  });
  if (computed.nextRaw === null) return computed;
  db.prepare(`UPDATE ${table} SET follow_up_strategy = ?, updated_at = ? WHERE id = ?`)
    .run(computed.nextRaw, now, id);
  return computed;
}
