/**
 * IPC core · 调度域 —— 唯一实现入口（校验 → scheduleStore/scheduler → 结果）。
 * schedule:list/set/toggle 与 MCP zhike_schedule_* 同源；runNow 经 registry 注入
 * 调度器句柄（句柄在 mcp/server/runtime 组装，main.ts 启动序列传入）。
 */
import { scheduleStore, SCHEDULE_KINDS, type ScheduleRow } from '../../services/scheduler/schedule-db';
import { assertEnum, requireBool, requireStr } from './args';
import { listShape } from './shape';

/** 列出全部定时任务（契约形状 {items, count}，旧字段 schedules 兼容一版） */
export function coreScheduleList(): Record<string, unknown> {
  return listShape(scheduleStore.list() as unknown[], 'schedules');
}

/** 新建或更新定时任务（平铺形状；id 缺省为新建。cron 合法性由 scheduleStore fail-fast） */
export function coreScheduleSet(a: Record<string, unknown>): ScheduleRow {
  const name = requireStr(a, 'name');
  const cronExpr = requireStr(a, 'cronExpr');
  assertEnum('kind', a.kind, SCHEDULE_KINDS);
  const input = {
    id: typeof a.id === 'string' && a.id.trim() ? a.id : undefined,
    name,
    kind: (a.kind as ScheduleRow['kind'] | undefined) ?? undefined,
    cronExpr,
    payload: (a.payload ?? undefined) as Record<string, unknown> | undefined,
  };
  return input.id ? scheduleStore.update(input.id, input) : scheduleStore.create(input);
}

/** 启停定时任务（enabled 必填 boolean；恢复启用后由调度器补算下次执行时间） */
export function coreScheduleToggle(a: Record<string, unknown>): ScheduleRow {
  const id = requireStr(a, 'id');
  const enabled = requireBool(a, 'enabled');
  return scheduleStore.setEnabled(id, enabled);
}

/** 立即执行一次（runNow 由 registry 注入：bootstrap 持调度器句柄） */
export function coreScheduleRunNow(runNow: (id: string) => unknown, a: Record<string, unknown>) {
  return runNow(requireStr(a, 'id'));
}
