/**
 * 评论复核工作台状态（zustand）
 *
 * 职责：
 *   - 结构化评论列表（复核工作台：按内容分组 → 批量通过/忽略 → 转线索闸门）
 *   - 合规清理（按留存期删除）
 *
 * 采集执行通道已切换为「用户本地 Chrome + MV3 扩展」（B 阶段接入）；
 * 本 store 只承载采集产物（comment_capture）的人工复核链，数据经 bridge.rpa。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import type {
  GradedComment,
  RpaCommentQuery,
  RpaReviewOutcome,
} from '../../client/shared/contract';

interface RpaState {
  comments: GradedComment[];
  selected: Set<string>;
  loading: boolean;
  toast: string | null;

  loadComments: (query?: RpaCommentQuery) => Promise<void>;
  toggleSelect: (id: string) => void;
  selectAllVisible: () => void;
  clearSelect: () => void;
  approve: () => Promise<void>;
  ignore: () => Promise<void>;
  purge: (days?: number) => Promise<void>;
  setToast: (msg: string | null) => void;
}

export const useRpaStore = create<RpaState>((set, get) => ({
  comments: [],
  selected: new Set<string>(),
  loading: false,
  toast: null,

  loadComments: async (query) => {
    set({ loading: true });
    try {
      set({ comments: await bridge.rpa.comments(query) });
    } catch (err) {
      set({ toast: err instanceof Error ? err.message : '评论加载失败' });
    } finally {
      set({ loading: false });
    }
  },

  toggleSelect: (id) => {
    const next = new Set(get().selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    set({ selected: next });
  },

  selectAllVisible: () => {
    const all = new Set(get().comments.filter((c) => c.reviewStatus === 'pending').map((c) => c.id));
    set({ selected: all });
  },

  clearSelect: () => set({ selected: new Set<string>() }),

  approve: async () => {
    const ids = [...get().selected];
    if (ids.length === 0) { set({ toast: '请先勾选评论' }); return; }
    try {
      const r: RpaReviewOutcome = await bridge.rpa.approve(ids);
      set({ toast: `已通过 ${r.updated} 条（转线索由质检闸门处理）`, selected: new Set() });
    } catch (err) {
      set({ toast: err instanceof Error ? err.message : '复核通过失败' }); // A-9-1
    }
    await get().loadComments();
  },

  ignore: async () => {
    const ids = [...get().selected];
    if (ids.length === 0) { set({ toast: '请先勾选评论' }); return; }
    try {
      const r: RpaReviewOutcome = await bridge.rpa.ignore(ids);
      set({ toast: `已忽略 ${r.updated} 条`, selected: new Set() });
    } catch (err) {
      set({ toast: err instanceof Error ? err.message : '复核忽略失败' }); // A-9-1
    }
    await get().loadComments();
  },

  purge: async (days) => {
    try {
      const r = await bridge.rpa.purge(days);
      set({ toast: `已清理 ${r.deleted} 条（截止 ${r.cutoff.slice(0, 10)}）` });
    } catch (err) {
      set({ toast: err instanceof Error ? err.message : '清理失败' }); // A-9-1
    }
    await get().loadComments();
  },

  setToast: (msg) => set({ toast: msg }),
}));
