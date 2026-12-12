/**
 * SQLite 数据层 —— 跟进策略步骤单步改写（v17.7）。
 * 纯序列化逻辑在 shared/lead/followup-strategy（双侧复用）；本文件只做
 * 「定位线索/评论线索行 → 单步原子改写 → 写回」的 db 落库，
 * 供 IPC core 与 MCP zhike_update_strategy_step 共用（接口统一后唯一实现）。
 */
import { getDb } from './connection';
import { parseFollowUpStrategy, stringifyFollowUpStrategy, updateStrategyStep } from '../../shared/lead/followup-strategy';

export type StrategyStepStatus = 'pending' | 'done' | 'skipped';

/** 单步原子改写：leadId 与 commentLeadId 二选一；status=pending 清空执行字段 */
export function strategyStepUpdateDb(input: {
  leadId?: string;
  commentLeadId?: string;
  stepIndex: number;
  status: StrategyStepStatus;
  result?: string;
  doneAt?: string;
  operator?: string;
}): { updated: boolean; leadId?: string; commentLeadId?: string; stepIndex: number; status: StrategyStepStatus } {
  const hasLead = typeof input.leadId === 'string' && input.leadId.trim() !== '';
  const hasComment = typeof input.commentLeadId === 'string' && input.commentLeadId.trim() !== '';
  if (hasLead === hasComment) throw new Error('leadId 与 commentLeadId 必须二选一');
  if (!['pending', 'done', 'skipped'].includes(input.status)) {
    throw new Error('status 非法：须为 pending/done/skipped');
  }
  const d = getDb();
  const table = hasLead ? 'leads' : 'comment_leads';
  const id = (hasLead ? input.leadId : input.commentLeadId)!;
  const label = hasLead ? '线索' : '评论线索';
  const row = d.prepare(`SELECT follow_up_strategy FROM ${table} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new Error(`${label} ${id} 不存在`);
  const strategy = parseFollowUpStrategy(row.follow_up_strategy);
  if (!strategy) throw new Error(`${label} ${id} 无有效跟进策略`);
  const next = updateStrategyStep(strategy, input.stepIndex, {
    status: input.status,
    ...(input.result !== undefined ? { result: String(input.result) } : {}),
    ...(input.doneAt !== undefined ? { doneAt: String(input.doneAt) } : {}),
    operator: input.operator ?? 'workbuddy',
  });
  if (!next) throw new Error(`stepIndex ${input.stepIndex} 越界（策略共 ${strategy.steps.length} 步）`);
  d.prepare(`UPDATE ${table} SET follow_up_strategy = ?, updated_at = ? WHERE id = ?`)
    .run(stringifyFollowUpStrategy(next), new Date().toISOString(), id);
  return {
    updated: true,
    ...(hasLead ? { leadId: id } : { commentLeadId: id }),
    stepIndex: input.stepIndex,
    status: input.status,
  };
}
