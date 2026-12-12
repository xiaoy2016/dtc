/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 行动任务域（v17.8 飞轮闭环）。
 */

/* ------------------------------ v17.8 用户行动任务（飞轮闭环） ------------------------------ */

/** WorkBuddy 创建、用户执行的行动任务状态机：pending → in_progress → done | skipped */
export type ActionTaskStatus = 'pending' | 'in_progress' | 'done' | 'skipped';

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const ACTION_TASK_STATUS = ['pending', 'in_progress', 'done', 'skipped'] as const;

/** 行动任务行（与 action_tasks 表一一对应，camelCase） */
export interface ActionTask {
  id: string;
  campaignId: string;
  leadId: string;
  commentLeadId: string;
  strategyStepIndex: number;
  title: string;
  instruction: string;
  channel: string;
  status: ActionTaskStatus;
  priority: 'high' | 'normal' | 'low';
  sourceSnapshotId: string;
  createdBy: string;
  assignedTo: string;
  dueAt: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
  result: string;
  feedback: string;
}

/** 行动任务桥接（执行台面板用；与 MCP 同表同源） */
export interface ActionTaskApi {
  list(query?: { status?: ActionTaskStatus; campaignId?: string; limit?: number }): Promise<ActionTask[]>;
  update(id: string, patch: {
    status: ActionTaskStatus;
    result?: string;
    feedback?: string;
  }): Promise<ActionTask>;
}
