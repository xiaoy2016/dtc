/**
 * IPC 接口定义 · 用户行动任务域（v17.8 飞轮闭环）：actionTask:*（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { ActionTask, ActionTaskStatus } from '../../shared/contract/action-task';

export type { ActionTask, ActionTaskStatus };

/** 局部更新补丁：状态必填；done/skipped 必须带 result（数据层校验），pending 撤销清执行痕迹 */
export interface ActionTaskPatch {
  status: ActionTaskStatus;
  result?: string;
  feedback?: string;
}

/* ---------- 查询 ---------- */
export interface ActionTaskListArgs {
  status?: ActionTaskStatus;
  campaignId?: string;
  limit?: number;
}
export type ActionTaskListResult = ActionTask[];

/* ---------- 更新（状态机 + 飞轮策略步骤回填） ---------- */
export interface ActionTaskUpdateArgs { id: string; patch: ActionTaskPatch }
export type ActionTaskUpdateResult = ActionTask;
