/**
 * Tickets Store —— 工单持久化 store
 *
 * 数据源：bridge.ticket（主进程 SQLite）
 * 所有写操作走 IPC，工单完成后主进程会自动生成后续工单（advance → 返回 nextTicket）
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import type {
  TicketRecord,
  TicketListQuery,
  TicketInsertInput,
  TicketPatchInput,
  TicketStatus,
  TicketType,
  TicketAdvanceResult,
} from '../../electron/shared/contract';

export type { TicketRecord, TicketListQuery, TicketInsertInput, TicketPatchInput, TicketStatus, TicketType, TicketAdvanceResult };

export interface TicketsState {
  items: TicketRecord[];
  loaded: boolean;
  loading: boolean;
  lastError: string | null;

  load: (query?: TicketListQuery) => Promise<void>;
  reload: () => Promise<void>;

  insert: (item: TicketInsertInput) => Promise<string>;
  update: (id: string, patch: TicketPatchInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /**
   * 状态推进：主进程自动追加 statusHistory，完成时自动生成后续工单
   * 返回 advance result（含 nextTicket）
   */
  advance: (
    id: string,
    newStatus: TicketStatus,
    operator?: string,
    notes?: string,
    extraPatch?: TicketPatchInput
  ) => Promise<TicketAdvanceResult>;

  /**
   * 外部模块（如线上运营的运营工单子集）写入工单后，把单条记录同步进全量 store，
   * 避免服务追踪 / 运营看板读到过期数据。只做单条 upsert，不整体覆盖。
   */
  syncFrom: (record: TicketRecord) => void;

  clear: () => Promise<void>;
  count: () => Promise<number>;

  setItemsForTest: (items: TicketRecord[]) => void;
}

export const useTicketsStore = create<TicketsState>()((set, get) => ({
  items: [],
  loaded: false,
  loading: false,
  lastError: null,

  load: async (query) => {
    set({ loading: true, lastError: null });
    try {
      const items = await bridge.ticket.list(query);
      set({ items, loaded: true });
    } catch (e) {
      set({ lastError: (e as Error).message });
    } finally {
      set({ loading: false });
    }
  },

  reload: async () => {
    set({ loaded: false });
    await get().load();
  },

  insert: async (item) => {
    const { id } = await bridge.ticket.insert(item);
    const row = await bridge.ticket.get(id);
    if (row) {
      set((s) => ({ items: [row, ...s.items] }));
    }
    return id;
  },

  update: async (id, patch) => {
    await bridge.ticket.update(id, patch);
    const row = await bridge.ticket.get(id);
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id);
      if (idx < 0 || !row) return s;
      const next = [...s.items];
      next[idx] = row;
      return { items: next };
    });
  },

  remove: async (id) => {
    await bridge.ticket.remove(id);
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
  },

  advance: async (id, newStatus, operator, notes, extraPatch) => {
    const result = await bridge.ticket.advance(id, newStatus, operator, notes, extraPatch);
    set((s) => {
      let next = s.items.map((i) => (i.id === id ? result.ticket : i));
      if (result.nextTicket) {
        // 如果已存在（advance 幂等重入）则覆盖，否则 prepend
        const idx = next.findIndex((i) => i.id === result.nextTicket!.id);
        if (idx >= 0) next[idx] = result.nextTicket;
        else next = [result.nextTicket, ...next];
      }
      return { items: next };
    });
    return result;
  },

  syncFrom: (record) => {
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === record.id);
      if (idx >= 0) {
        const next = [...s.items];
        next[idx] = record;
        return { items: next };
      }
      return { items: [record, ...s.items] };
    });
  },

  clear: async () => {
    await bridge.ticket.clear();
    set({ items: [] });
  },

  count: () => bridge.ticket.count(),

  setItemsForTest: (items) => set({ items, loaded: true }),
}));
