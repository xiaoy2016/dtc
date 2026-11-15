/**
 * 渠道账号状态（v0.4 发布域下线后收缩为账号域 store，T-AC-001 拆分）
 * 凭证永远只在保存入参中出现，store 里保存的是掩码化后的账号列表。
 * 采集账号（get_channel_accounts 只读工具 / 巡航采集）经 bridge.channel.accountList 共享本缓存。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import type {
  ChannelAccount,
  ChannelAccountInput,
} from '../../client/shared/contract';

interface ChannelAccountsState {
  accounts: ChannelAccount[];
  loaded: boolean;
  /** 最近一次加载失败的错误信息（null = 正常） */
  error: string | null;

  load: () => Promise<void>;
  save: (input: ChannelAccountInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useChannelAccountsStore = create<ChannelAccountsState>((set, get) => ({
  accounts: [],
  loaded: false,
  error: null,

  load: async () => {
    try {
      const accounts = await bridge.channel.accountList();
      set({ accounts, loaded: true, error: null });
    } catch (err) {
      console.error('[channel-accounts] load failed:', err);
      set({
        loaded: true,
        error: err instanceof Error ? err.message : '渠道账号加载失败',
      });
    }
  },

  save: async (input) => {
    const payload: ChannelAccountInput = input.id
      ? input
      : { ...input, id: uid('cha') };
    await bridge.channel.accountSave(payload);
    await get().load();
  },

  remove: async (id) => {
    await bridge.channel.accountRemove(id);
    // 全量回读：同时刷新本模块与其他模块共享的账号缓存
    await get().load();
  },
}));

/* ------------------------------ selectors ------------------------------ */

/** 按平台过滤账号（采集/发布入口的平台 → 可用账号） */
export function selectAccountsByPlatform(
  accounts: ChannelAccount[],
  platform: ChannelAccount['platform']
): ChannelAccount[] {
  return accounts.filter((a) => a.platform === platform && a.status !== 'disabled');
}
