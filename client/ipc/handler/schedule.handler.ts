/**
 * IPC Handler · 调度域（v14.0 无人值守基座）：schedule:*。
 * 定时任务列表/新建更新/启停/立即执行；业务语义收口在 ipc/core/schedule.core.ts
 * （MCP zhike_schedule_* 同源）。runNow 需要 mcp/server/runtime 持有的调度器句柄，
 * 由 registry → main.ts 启动序列注入（句柄在 startClientMcp 内创建）。
 */
import { ipcMain } from 'electron';
import { SCHEDULE_LIST, SCHEDULE_SET, SCHEDULE_TOGGLE, SCHEDULE_RUN_NOW } from '../channel/schedule.channel';
import { guard, withTimeout } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { coreScheduleList, coreScheduleSet, coreScheduleToggle, coreScheduleRunNow } from '../core/schedule.core';

type RunNowFn = (id: string) => unknown;

export function registerScheduleHandler(runNow: RunNowFn): void {
  /** 列出全部定时任务（{items, count}，旧字段 schedules 兼容一版） */
  ipcMain.handle(SCHEDULE_LIST, withChannelLog(SCHEDULE_LIST, guard(() => coreScheduleList())));
  /** 新建或更新定时任务（平铺：{id?, name, kind, cronExpr, payload?}；cron 非法 fail-fast） */
  ipcMain.handle(SCHEDULE_SET, withChannelLog(SCHEDULE_SET, guard((_e, args) =>
    coreScheduleSet(args as Record<string, unknown>))));
  /** 启停定时任务（enabled 必填 boolean） */
  ipcMain.handle(SCHEDULE_TOGGLE, withChannelLog(SCHEDULE_TOGGLE, guard((_e, args) =>
    coreScheduleToggle(args as Record<string, unknown>))));
  /** 立即执行一次指定调度（不计 cron 等待；执行期间单飞锁生效；任务可能较久，超时 120s） */
  ipcMain.handle(SCHEDULE_RUN_NOW, withChannelLog(SCHEDULE_RUN_NOW, guard(withTimeout(120_000, (_e, args) =>
    coreScheduleRunNow(runNow, args as Record<string, unknown>)))));
}
