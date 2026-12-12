/**
 * 消息通知中心 —— 工单提醒（今日待办 / 逾期 / 工作流流转）
 *
 * 通知由工单数据派生（syncFromTickets），同一工单同一天只推一次；
 * 新增通知会同时推送一条系统级通知（Electron 原生）。
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import { persistedStorage } from '@/store/settings';
import type { TicketRecord } from '@/store/tickets';
import { isTicketTerminal } from '../../client/shared/ticket/ticket-flow';

/** 今日到期且未完成的工单（v0.4 T-DL-002：自 ops-tickets 选择器内联，工单 store 已下线） */
function selectTodayTickets(items: TicketRecord[], today: string): TicketRecord[] {
  return items
    .filter((t) => t.dueDate === today && !isTicketTerminal(t.status))
    .sort((a, b) => (a.executionTime ?? '').localeCompare(b.executionTime ?? ''));
}

/** 已逾期且未完成的工单 */
function selectOverdueTickets(items: TicketRecord[], today: string): TicketRecord[] {
  return items
    .filter((t) => !!t.dueDate && t.dueDate < today && !isTicketTerminal(t.status))
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
}

export type NotificationKind = 'ticket-due' | 'ticket-overdue' | 'workflow';

export interface AppNotification {
  id: string;
  /** 去重键：同一来源同一天只推一次 */
  dedupeKey: string;
  kind: NotificationKind;
  title: string;
  body: string;
  ticketId?: string;
  /** 点击后跳转的模块（v11：marketing 已移除，工单类通知统一跳服务追踪） */
  target: 'tickets';
  createdAt: string;
  read: boolean;
}

interface NotificationsState {
  items: AppNotification[];
  push: (n: Omit<AppNotification, 'id' | 'createdAt' | 'read'>) => AppNotification | null;
  markRead: (id: string) => void;
  markAllRead: () => void;
  remove: (id: string) => void;
  clear: () => void;
  /**
   * 由工单数据同步今日待办提醒
   * @returns 本次新增的通知数
   */
  syncFromTickets: (tickets: TicketRecord[], today: string) => number;
}

/** 系统级通知（Electron 原生），浏览器环境自动降级 */
function systemNotify(title: string, body: string) {
  void bridge.notify
    .push({ title, body })
    .catch(() => {
      /* 系统通知不可用时静默降级为应用内通知 */
    });
}

export const useNotificationsStore = create<NotificationsState>()(
  persist(
    (set, get) => ({
      items: [],

  push: (n) => {
    if (get().items.some((i) => i.dedupeKey === n.dedupeKey)) return null;
    const item: AppNotification = {
      ...n,
      id: uid('ntf'),
      createdAt: new Date().toISOString(),
      read: false,
    };
    set((s) => ({ items: [item, ...s.items].slice(0, 100) }));
    systemNotify(item.title, item.body);
    return item;
  },

  markRead: (id) =>
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, read: true } : i)) })),

  markAllRead: () => set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) })),

  remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),

  clear: () => set({ items: [] }),

  syncFromTickets: (tickets, today) => {
    const due = selectTodayTickets(tickets, today);
    const overdue = selectOverdueTickets(tickets, today);

    let added = 0;

    for (const t of due) {
      const stage = t.opsStage === 'DataCollect' ? '回收数据' : '创作并投放';
      const n = get().push({
        dedupeKey: `due:${t.id}:${today}`,
        kind: 'ticket-due',
        title: '今日待办工单',
        body: `${t.executionTime ? t.executionTime.split(' ')[1] + ' ' : ''}${stage}：${t.customerName}`,
        ticketId: t.id,
        target: 'tickets',
      });
      if (n) added += 1;
    }

    for (const t of overdue) {
      const n = get().push({
        dedupeKey: `overdue:${t.id}:${today}`,
        kind: 'ticket-overdue',
        title: '工单已逾期',
        body: `${t.dueDate} 到期：${t.customerName}`,
        ticketId: t.id,
        target: 'tickets',
      });
      if (n) added += 1;
    }

    // 汇总提醒（每日一条），便于一眼看到今日工作量
    if (due.length) {
      const n = get().push({
        dedupeKey: `summary:${today}`,
        kind: 'ticket-due',
        title: `今日共 ${due.length} 个工单待完成`,
        body: due
          .slice(0, 3)
          .map((t) => t.customerName)
          .join('；'),
        target: 'tickets',
      });
      if (n) added += 1;
    }

    return added;
    },
  }),
    {
      name: 'dtc-dms:notifications',
      storage: persistedStorage,
    }
  )
);

export function selectUnreadCount(items: AppNotification[]): number {
  return items.filter((i) => !i.read).length;
}
