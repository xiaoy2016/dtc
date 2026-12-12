/**
 * IPC core · 用户行动任务域 —— 唯一实现入口（校验 → services/sqlite → 结果）。
 * coreActionTaskList/Update 为 IPC 通道（包装形状）；coreActionTaskCreate/UpdateAgent/ListAgent
 * 为 MCP-only 平铺形状操作，未来开 IPC 通道直接复用。
 */
import { actionTaskList, actionTaskUpdate, actionTaskCreate } from '../../services/sqlite';
import { requireFlywheelTables } from '../../services/sqlite/flywheel';
import { validateActionTaskList, validateActionTaskUpdate } from '../validator/action-tasks.validator';
import type { ActionTaskStatus } from '../../shared/contract/action-task';
import { assertEnum, requireStr } from './args';

/* ------------------------------ IPC 通道（包装形状） ------------------------------ */

export function coreActionTaskList(args: unknown) {
  return actionTaskList(validateActionTaskList(args));
}

export function coreActionTaskUpdate(args: unknown) {
  const { id, patch } = validateActionTaskUpdate(args);
  return actionTaskUpdate(id, patch);
}

/* ------------------------------ MCP-only（平铺形状） ------------------------------ */

/** WorkBuddy 创建用户行动任务（campaignId 不存在自动补建意图；channel 必填） */
export function coreActionTaskCreate(a: Record<string, unknown>): { taskId: string; created: boolean } {
  requireFlywheelTables();
  assertEnum('priority', a.priority, ['high', 'normal', 'low']);
  return actionTaskCreate({
    title: requireStr(a, 'title'),
    instruction: typeof a.instruction === 'string' ? a.instruction : undefined,
    campaignId: typeof a.campaignId === 'string' ? a.campaignId : undefined,
    leadId: typeof a.leadId === 'string' ? a.leadId : undefined,
    commentLeadId: typeof a.commentLeadId === 'string' ? a.commentLeadId : undefined,
    strategyStepIndex: Number.isFinite(Number(a.strategyStepIndex)) ? Number(a.strategyStepIndex) : undefined,
    channel: requireStr(a, 'channel'),
    priority: (a.priority as 'high' | 'normal' | 'low' | undefined) ?? 'normal',
    sourceSnapshotId: typeof a.sourceSnapshotId === 'string' ? a.sourceSnapshotId : undefined,
    dueAt: typeof a.dueAt === 'string' ? a.dueAt : undefined,
  });
}

/** Agent 更新行动任务状态（审计 actor=workbuddy / entry=mcp） */
export function coreActionTaskUpdateAgent(a: Record<string, unknown>) {
  const taskId = requireStr(a, 'taskId');
  const status = String(a.status ?? '');
  assertEnum('status', status, ['pending', 'in_progress', 'done', 'skipped']);
  const task = actionTaskUpdate(
    taskId,
    { status: status as 'pending' | 'in_progress' | 'done' | 'skipped', result: String(a.result ?? ''), feedback: String(a.feedback ?? '') },
    { actor: 'workbuddy', entry: 'mcp' },
  );
  return {
    taskId,
    status: task.status,
    updated: true,
    strategyStepBackfilled: task.strategyStepBackfilled,
  };
}

/** Agent 查询行动任务（平铺形状 + leadId 过滤） */
export function coreActionTaskListAgent(a: Record<string, unknown>) {
  return actionTaskList({
    status: (a.status ?? undefined) as ActionTaskStatus | undefined,
    campaignId: typeof a.campaignId === 'string' && a.campaignId.trim() ? a.campaignId.trim() : undefined,
    leadId: typeof a.leadId === 'string' && a.leadId.trim() ? a.leadId.trim() : undefined,
    limit: Math.min(Math.max(Number(a.limit) || 50, 1), 500),
  });
}
