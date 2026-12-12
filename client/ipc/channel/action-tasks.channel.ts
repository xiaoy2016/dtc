/**
 * IPC 通道常量 · 用户行动任务域（v17.8 飞轮闭环）：actionTask:*。
 * 单一来源：preload.ts 与 handler/action-tasks.handler.ts 均引用本文件，禁止散落字符串。
 */
export const ACTION_TASK_LIST = 'actionTask:list';
export const ACTION_TASK_UPDATE = 'actionTask:update';
/* ---------- Agent 写通道（MCP zhike_create_action_task 同源） ---------- */
export const ACTION_TASK_CREATE = 'actionTask:create';
