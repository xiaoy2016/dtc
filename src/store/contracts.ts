/**
 * Contracts Store —— 合同持久化 store
 *
 * 数据源：bridge.contract（主进程 SQLite contracts 表）
 * 所有读/写都走 IPC
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import type {
  ContractRecord,
  ContractInsertInput,
  ContractPatchInput,
  ContractListQuery,
} from '../../electron/shared/contract';

export type { ContractRecord, ContractInsertInput, ContractPatchInput, ContractListQuery };

export interface ContractState {
  items: ContractRecord[];
  loaded: boolean;
  loading: boolean;

  load: (query?: ContractListQuery) => Promise<void>;
  reload: () => Promise<void>;
  insert: (item: ContractInsertInput) => Promise<string>;
  update: (id: string, patch: ContractPatchInput) => Promise<void>;
  /** 状态推进（主进程状态机守卫）：省略 toStatus 按线性下一状态，仅可显式 'Terminated' 终止 */
  advance: (id: string, toStatus?: 'Terminated') => Promise<ContractRecord>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
  count: () => Promise<number>;
}

export const useContractsStore = create<ContractState>()((set, get) => ({
  items: [],
  loaded: false,
  loading: false,

  load: async (query) => {
    set({ loading: true });
    try {
      const items = await bridge.contract.list(query);
      set({ items, loaded: true });
    } finally {
      set({ loading: false });
    }
  },

  reload: async () => {
    set({ loaded: false });
    await get().load();
  },

  insert: async (item) => {
    const { id } = await bridge.contract.insert(item);
    const row = await bridge.contract.get(id);
    if (row) {
      set((s) => ({ items: [row, ...s.items] }));
    }
    return id;
  },

  update: async (id, patch) => {
    await bridge.contract.update(id, patch);
    set((s) => ({
      items: s.items.map((c) =>
        c.id === id
          ? { ...c, ...patch, updatedAt: new Date().toISOString() }
          : c
      ),
    }));
  },

  advance: async (id, toStatus) => {
    const row = await bridge.contract.advance(id, toStatus);
    set((s) => ({
      items: s.items.map((c) => (c.id === id ? row : c)),
    }));
    return row;
  },

  remove: async (id) => {
    await bridge.contract.remove(id);
    set((s) => ({ items: s.items.filter((c) => c.id !== id) }));
  },

  clear: async () => {
    await bridge.contract.clear();
    set({ items: [] });
  },

  count: () => bridge.contract.count(),
}));
