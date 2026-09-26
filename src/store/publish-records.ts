/**
 * 发布记录状态 —— publish_records 真值表的渲染层镜像（v0.3 P04）
 *
 * 发布明细唯一真值在 SQLite publish_records；本 store 只做加载与刷新缓存，
 * 写入/状态推进由投放编排（PublishModal）与补确认（投放中心）经 bridge 三通道显式触发。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import type { PublishRecord } from '../../electron/shared/contract';

interface PublishRecordsState {
  records: PublishRecord[];
  loaded: boolean;

  load: () => Promise<void>;
  /** 投放 / 补确认后刷新缓存 */
  refresh: () => Promise<void>;
}

export const usePublishRecordsStore = create<PublishRecordsState>((set) => ({
  records: [],
  loaded: false,

  load: async () => {
    try {
      const records = await bridge.channel.publishRecordList();
      set({ records, loaded: true });
    } catch (err) {
      console.error('[publish-records] load failed:', err);
      set({ loaded: true });
    }
  },

  refresh: async () => {
    try {
      const records = await bridge.channel.publishRecordList();
      set({ records });
    } catch (err) {
      console.error('[publish-records] refresh failed:', err);
    }
  },
}));
