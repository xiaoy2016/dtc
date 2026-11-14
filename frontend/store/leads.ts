/**
 * Leads Store —— 线索持久化 store
 *
 * 数据源：bridge.lead（主进程 SQLite）
 * 所有读/写都走 IPC，组件层不直接操作 capture.pool
 * 提供从 capture 线索池 → leads 表的一次性迁移入口
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import type {
  LeadRecord,
  LeadListQuery,
  LeadInsertInput,
  LeadPatchInput,
  LeadStatus,
  LeadGrade,
  LeadFollowUpEntry,
  LeadQualityReviewInput,
} from '../../client/shared/contract';

export type { LeadRecord, LeadListQuery, LeadInsertInput, LeadPatchInput, LeadStatus, LeadGrade, LeadFollowUpEntry, LeadQualityReviewInput };

export interface LeadState {
  items: LeadRecord[];
  loaded: boolean;
  loading: boolean;
  lastError: string | null;

  /** 从 SQLite 拉取列表（带查询条件） */
  load: (query?: LeadListQuery) => Promise<void>;
  reload: () => Promise<void>;

  /** 单条 upsert（id 冲突时覆盖基础字段） */
  upsert: (item: LeadInsertInput) => Promise<string>;
  /** 批量新增（INSERT OR IGNORE，不覆盖已存在） */
  batchInsert: (items: LeadInsertInput[]) => Promise<string[]>;
  update: (id: string, patch: LeadPatchInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
  count: () => Promise<number>;

  /**
   * 线索成交联动：从线索创建合同草稿（status=Quoted），同时将线索标记为 Converted。
   * 返回新合同 id。
   */
  convertToContract: (leadId: string, amount?: number, items?: string[]) => Promise<string>;

  /** 人工复核（FR-E8.2）：追加 reviewHistory 并更新质量标签，主进程返回更新后的完整记录 */
  reviewQuality: (id: string, review: LeadQualityReviewInput) => Promise<void>;

  /**
   * 一次性迁移入口：把 capture store 的 pool 写入 leads 表
   * 已存在的（同 id）会被忽略，不会覆盖用户跟进历史
   */
  migrateFromCapture: (
    pool: Array<{ id: string; name: string; source: string; demand: string; score: number; reply: string; fromCaptureId: string; createdAt: string }>
  ) => Promise<{ inserted: number; skipped: number }>;

  /** 调试用 */
  setItemsForTest: (items: LeadRecord[]) => void;
}

export const useLeadsStore = create<LeadState>()((set, get) => ({
  items: [],
  loaded: false,
  loading: false,
  lastError: null,

  load: async (query) => {
    set({ loading: true, lastError: null });
    try {
      const items = await bridge.lead.list(query);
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

  upsert: async (item) => {
    const { id } = await bridge.lead.upsert(item);
    const row = await bridge.lead.get(id);
    if (row) {
      set((s) => {
        const idx = s.items.findIndex((i) => i.id === row.id);
        const next = [...s.items];
        if (idx >= 0) next[idx] = row;
        else next.unshift(row);
        return { items: next };
      });
    }
    return id;
  },

  batchInsert: async (items) => {
    const ids = await bridge.lead.batchInsert(items);
    // 重新拉取以保持 items 数组与 DB 一致
    await get().reload();
    return ids;
  },

  update: async (id, patch) => {
    await bridge.lead.update(id, patch);
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id);
      if (idx < 0) return s;
      const next = [...s.items];
      next[idx] = { ...next[idx], ...patch, updatedAt: new Date().toISOString() };
      return { items: next };
    });
  },

  remove: async (id) => {
    await bridge.lead.remove(id);
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
  },

  clear: async () => {
    await bridge.lead.clear();
    set({ items: [] });
  },

  count: async () => bridge.lead.count(),

  convertToContract: async (leadId, amount, items) => {
    // 原子链路：主进程同事务完成「建合同（Quoted）+ 线索标记 Converted」，
    // 已成交/已存在合同会被主进程拒绝，杜绝两步 IPC 的中间态
    const { contractId } = await bridge.lead.convertToContract(leadId, { amount, items });
    const lead = await bridge.lead.get(leadId);
    set((s) => ({
      items: s.items.map((i) =>
        i.id === leadId && lead ? lead : { ...i, status: 'Converted', isCustomerCreated: true }
      ),
    }));
    return contractId;
  },

  reviewQuality: async (id, review) => {
    // 不覆盖原则在主进程保证：复核仅追加 reviewHistory，返回带最新标签的完整记录
    const row = await bridge.lead.reviewQuality(id, review);
    if (row) {
      set((s) => ({ items: s.items.map((i) => (i.id === id ? row : i)) }));
    }
  },

  migrateFromCapture: async (pool) => {
    if (!pool.length) return { inserted: 0, skipped: 0 };

    // 先查出已存在的 id
    const existingIds = new Set((await bridge.lead.list()).map((r) => r.id));

    const toInsert: LeadInsertInput[] = [];
    let skipped = 0;
    for (const p of pool) {
      if (existingIds.has(p.id)) {
        skipped++;
        continue;
      }
      const score = p.score ?? 0;
      toInsert.push({
        id: p.id,
        name: p.name,
        source: p.source,
        demand: p.demand,
        grade: score >= 75 ? 'A' : score >= 55 ? 'B' : 'C',
        fromCaptureId: p.fromCaptureId,
        initialScore: score,
        suggestedReply: p.reply ?? '',
        createdAt: p.createdAt,
      });
    }

    if (toInsert.length) {
      await bridge.lead.batchInsert(toInsert);
    }
    await get().reload();
    return { inserted: toInsert.length, skipped };
  },

  setItemsForTest: (items) => set({ items, loaded: true }),
}));
