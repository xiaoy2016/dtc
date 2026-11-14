import { bridge } from '@/lib/bridge';
import { toast } from '@/components/ui/Toast';
import { useOnlineOpsStore, todayStr } from '@/store/online-ops';
import { useOpsTicketsStore, selectOpsTickets, isTicketDone } from '@/store/ops-tickets';
import { useTicketsStore } from '@/store/tickets';
import { useNotificationsStore } from '@/store/notifications';
import { dispatchTicketsForDate } from '@/services/ops-dispatch';
import type { ScheduleItem } from '@/types';

/**
 * 排期级联变更服务（v0.2 M3 · T3）
 *
 * 把原本写死在 online-ops/index.tsx 组件内的「排期 → 工单/发布记录/消息中心」
 * 级联逻辑收敛为可复用服务：UI（排期弹窗/日历按钮）与运营 Agent（M3 T6 写入工具）
 * 共用同一份级联行为，避免两处实现漂移。
 *
 * 约定：
 * - 失败路径 toast 提示并尽力继续（与既有组件内实现一致），不整体抛错中断
 * - 返回值携带执行结果计数，由调用方决定成功话术
 */

/** 改期后级联同步关联未完成工单的到期日与执行时间（OP-22） */
export async function syncLinkedTicketDates(
  scheduleId: string,
  date: string,
  time?: string
): Promise<void> {
  const linked = useTicketsStore
    .getState()
    .items.filter((t) => t.opsScheduleId === scheduleId && !isTicketDone(t.status));
  for (const t of linked) {
    try {
      await useTicketsStore.getState().update(t.id, {
        dueDate: date,
        executionTime: `${date} ${time || '待定'}`,
      });
    } catch (e) {
      toast.error(`同步工单到期日失败：${(e as Error).message}`);
    }
  }
}

/**
 * 删除排期并级联清理：发布记录（避免投放中心孤儿分组）与未完成运营工单。
 * 已完结工单与效果数据保留，不随排期删除。
 * @returns 清理掉的未完成工单数
 */
export async function deleteScheduleCascade(id: string): Promise<number> {
  useOnlineOpsStore.getState().removeItem(id);
  try {
    await bridge.channel.publishRecordRemoveByItem(id);
  } catch (e) {
    toast.error(`清理发布记录失败：${(e as Error).message}`);
  }
  const openTickets = selectOpsTickets(useTicketsStore.getState().items).filter(
    (t) => t.opsScheduleId === id && !isTicketDone(t.status)
  );
  let removed = 0;
  for (const t of openTickets) {
    try {
      await useOpsTicketsStore.getState().remove(t.id);
      removed++;
    } catch (e) {
      toast.error(`删除关联工单失败：${(e as Error).message}`);
      break;
    }
  }
  return removed;
}

/** 为排期批量生成待办工单，并同步到消息中心（幂等：已有未终止工单的排期自动跳过） */
export async function createTicketsAndSync(items: ScheduleItem[]): Promise<number> {
  const result = await useOpsTicketsStore.getState().createFor(items);
  if (result.created.length) {
    useNotificationsStore.getState().syncFromTickets(result.created, todayStr());
  }
  return result.created.length;
}

/**
 * OP-22 按日派单：为指定日期（通常今天）到期的排期自动建单，
 * 同步全量工单 store 与消息中心。幂等可重入。
 * @returns 本次新建的工单数
 */
export async function dispatchAndSyncToday(items: ScheduleItem[], date: string): Promise<number> {
  const result = await dispatchTicketsForDate(items, date);
  for (const ticket of result.created) {
    useTicketsStore.getState().syncFrom(ticket);
  }
  if (result.created.length) {
    useNotificationsStore.getState().syncFromTickets(result.created, date);
  }
  return result.created.length;
}
