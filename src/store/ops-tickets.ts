/**
 * 运营工单 store —— 线上运营模块专用（facade）
 *
 * 关键约束（MAJ-09 收敛）：运营工单是 tickets 表的子集，**内存中只有一份真值**，
 * 即 `useTicketsStore`（全量）。本 store 不再持有独立 `items` 副本，改为从全量 store
 * 派生；所有写操作直接落到全量 store（经 syncFrom / advance / remove），避免双副本不同步。
 */
import { create } from 'zustand';
import { useMemo } from 'react';
import { bridge } from '@/lib/bridge';
import {
  createOpsTickets,
  type OpsTicketContext,
  type OpsTicketCreateResult,
} from '@/services/ops-dispatch';
import type { ScheduleItem } from '@/types';
import type { TicketRecord, TicketStatus, TicketAdvanceResult } from '@/store/tickets';
import { useTicketsStore } from '@/store/tickets';
import { isTicketTerminal } from '../../electron/shared/ticket-flow';

const OPS_TYPE = 'OperationalExecution';

interface OpsTicketsState {
  loaded: boolean;
  loading: boolean;
  lastError: string | null;

  /** 保证全量工单已加载（运营工单是其子集） */
  load: () => Promise<void>;
  /** 按排期批量生成运营工单（AI 规划落地为待办） */
  createFor: (
    items: ScheduleItem[],
    context?: OpsTicketContext
  ) => Promise<OpsTicketCreateResult>;
  /** 推进工单状态（Pending → InProgress → Completed） */
  advance: (
    id: string,
    status: TicketStatus,
    operator?: string,
    notes?: string
  ) => Promise<TicketAdvanceResult>;
  remove: (id: string) => Promise<void>;
}

export const useOpsTicketsStore = create<OpsTicketsState>()((set) => ({
  loaded: false,
  loading: false,
  lastError: null,

  load: async () => {
    set({ loading: true, lastError: null });
    try {
      // 单份真值在全量 store：仅保证其已拉取，不另存一份
      if (!useTicketsStore.getState().loaded) {
        await useTicketsStore.getState().load();
      }
      set({ loaded: true });
    } catch (e) {
      set({ lastError: (e as Error).message });
    } finally {
      set({ loading: false });
    }
  },

  createFor: async (items, context) => {
    const result = await createOpsTickets(items, context);
    // 单条 upsert 进全量 store（无独立副本），运营视图自动派生更新
    for (const t of result.created) useTicketsStore.getState().syncFrom(t);
    return result;
  },

  advance: async (id, status, operator, notes) => {
    // 直接走全量 store 的 advance（含 nextTicket 处理与单副本更新）
    return useTicketsStore.getState().advance(id, status, operator ?? '我', notes);
  },

  remove: async (id) => {
    // 直接走全量 store 的 remove（含 SQLite 删除与单副本更新）
    await useTicketsStore.getState().remove(id);
  },
}));

/* ------------------------------ 派生选择器 ------------------------------ */

/**
 * 运营工单 = 全量工单中 type === OperationalExecution 的派生视图（纯函数，无独立副本）。
 */
export function selectOpsTickets(items: TicketRecord[]): TicketRecord[] {
  return items.filter((t) => t.type === OPS_TYPE);
}

/** 在组件内安全使用：基于全量 store 派生，useMemo 保证引用稳定 */
export function useOpsTickets(): TicketRecord[] {
  const items = useTicketsStore((s) => s.items);
  return useMemo(() => selectOpsTickets(items), [items]);
}

/**
 * 终态判定复用状态机唯一定义（electron/shared/ticket-flow.ts），此处不再另写一份。
 * 保留 isTicketDone 名称以兼容既有调用方。
 */
export const isTicketDone = isTicketTerminal;

/** 取排期关联的工单（优先取发布执行阶段） */
export function selectTicketBySchedule(
  items: TicketRecord[],
  scheduleId: string
): TicketRecord | undefined {
  return items.find((t) => t.opsScheduleId === scheduleId && t.opsStage === 'Publish');
}

/** 今日到期且未完成的工单 */
export function selectTodayTickets(items: TicketRecord[], today: string): TicketRecord[] {
  return items
    .filter((t) => t.dueDate === today && !isTicketDone(t.status))
    .sort((a, b) => (a.executionTime ?? '').localeCompare(b.executionTime ?? ''));
}

/** 已逾期且未完成的工单 */
export function selectOverdueTickets(items: TicketRecord[], today: string): TicketRecord[] {
  return items
    .filter((t) => !!t.dueDate && t.dueDate < today && !isTicketDone(t.status))
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
}
