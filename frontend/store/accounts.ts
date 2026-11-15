/**
 * 采集账号状态（ADR-0021 · T-AC-001 采集账号域）
 * 采集账号 = 平台登录态会话的登记记录（无凭证字段），登录态本体在浏览器会话分区。
 * get_accounts 只读工具与巡航采集共享本缓存；新增账号走 Agent save_account 写工具。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import type {
  CollectorAccount,
  CollectorAccountInput,
} from '../../client/shared/contract';

interface AccountsState {
  accounts: CollectorAccount[];
  loaded: boolean;
  /** 最近一次加载失败的错误信息（null = 正常） */
  error: string | null;

  load: () => Promise<void>;
  save: (input: CollectorAccountInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** 参与巡航开关（T-AC-010）：启用/停用后全量回读刷新 */
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
}

export const useAccountsStore = create<AccountsState>((set, get) => ({
  accounts: [],
  loaded: false,
  error: null,

  load: async () => {
    try {
      const accounts = await bridge.accounts.list();
      set({ accounts, loaded: true, error: null });
    } catch (err) {
      console.error('[accounts] load failed:', err);
      set({
        loaded: true,
        error: err instanceof Error ? err.message : '采集账号加载失败',
      });
    }
  },

  save: async (input) => {
    await bridge.accounts.save(input);
    // 全量回读：同时刷新本模块与其他模块共享的账号缓存
    await get().load();
  },

  remove: async (id) => {
    await bridge.accounts.remove(id);
    await get().load();
  },

  setEnabled: async (id, enabled) => {
    await bridge.accounts.setEnabled(id, enabled);
    await get().load();
  },
}));

/* ------------------------------ selectors ------------------------------ */

/** 按平台过滤账号（巡航采集入口的平台 → 可用采集账号） */
export function selectAccountsByPlatform(
  accounts: CollectorAccount[],
  platform: CollectorAccount['platform']
): CollectorAccount[] {
  return accounts.filter((a) => a.platform === platform);
}
