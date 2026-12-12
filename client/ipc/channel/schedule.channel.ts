/**
 * IPC 通道常量 · 调度域（v14.0 无人值守基座）：schedule:*。
 * 定时任务 CRUD / 启停 / 立即执行（MCP zhike_schedule_* 同源）。
 * 单一来源：preload.ts 与 handler/schedule.handler.ts 均引用本文件，禁止散落字符串。
 */
export const SCHEDULE_LIST = 'schedule:list';
export const SCHEDULE_SET = 'schedule:set';
export const SCHEDULE_TOGGLE = 'schedule:toggle';
export const SCHEDULE_RUN_NOW = 'schedule:runNow';
