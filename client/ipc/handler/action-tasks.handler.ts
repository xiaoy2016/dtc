/**
 * IPC Handler · 用户行动任务域（v17.8 飞轮闭环）：actionTask:*。
 * 接口统一架构（2026-12-11）：handler 只做「通道绑定 + withChannelLog/guard 包装」，
 * 业务语义收口在 ipc/core/action-tasks.core.ts（MCP zhike_*action_task 共用同一 core）。
 */
import { ipcMain } from 'electron';
import { ACTION_TASK_LIST, ACTION_TASK_UPDATE, ACTION_TASK_CREATE } from '../channel/action-tasks.channel';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { coreActionTaskList, coreActionTaskUpdate, coreActionTaskCreate } from '../core/action-tasks.core';

export function registerActionTasksHandler(): void {
  /** 分页查询行动任务（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(ACTION_TASK_LIST, withChannelLog(ACTION_TASK_LIST, guard((_e, args) => coreActionTaskList(args))));

  /** 局部更新任务字段（patch 为增量字段：状态/完成时间等；done/skipped 必带 result） */
  ipcMain.handle(ACTION_TASK_UPDATE, withChannelLog(ACTION_TASK_UPDATE, guard((_e, args) => coreActionTaskUpdate(args))));

  /** WorkBuddy 创建用户行动任务（channel 必填，campaignId 不存在自动补建意图；MCP zhike_create_action_task 同源） */
  ipcMain.handle(ACTION_TASK_CREATE, withChannelLog(ACTION_TASK_CREATE, guard((_e, args) => coreActionTaskCreate(args as Record<string, unknown>))));
}
