/**
 * IPC 参数校验 · 用户行动任务域（v17.8 飞轮闭环）：actionTask:*。
 * 边界纪律：id 必填非空；patch.status 必须为任务状态枚举
 * （done/skipped 必带 result 的纪律由数据层 actionTaskUpdate 校验）。
 */
import { reqStr, reqObj, optObj, optStr, optEnum, optNum, reqEnum } from './kit';
import type { ActionTaskListArgs, ActionTaskUpdateArgs } from '../interface/action-tasks.interface';
import type { ActionTaskStatus } from '../../shared/contract/action-task';
import { ACTION_TASK_STATUS } from '../../shared/contract/action-task';

export const validateActionTaskList = (args: unknown): ActionTaskListArgs => {
  const q = optObj(args, 'query') ?? {};
  return {
    status: optEnum(q, 'status', ACTION_TASK_STATUS) as ActionTaskStatus | undefined,
    campaignId: optStr(q, 'campaignId'),
    limit: optNum(q, 'limit'),
  };
};

export const validateActionTaskUpdate = (args: unknown): ActionTaskUpdateArgs => {
  const patch = reqObj(args, 'patch');
  return {
    id: reqStr(args, 'id'),
    patch: {
      status: reqEnum(patch, 'status', ACTION_TASK_STATUS) as ActionTaskStatus,
      result: optStr(patch, 'result'),
      feedback: optStr(patch, 'feedback'),
    },
  };
};
