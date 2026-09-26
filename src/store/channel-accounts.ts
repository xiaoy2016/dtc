/**
 * 渠道账号状态 —— 投放中心与投放入口共享
 * 凭证永远只在保存入参中出现，store 里保存的是掩码化后的账号列表。
 * descriptors 是主进程渠道注册表的自描述镜像（IPC describeAll 同步），
 * 渲染层所有渠道 UI（配置表单 / 投放分流 / 指引文案）都由它驱动。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import type {
  ChannelAccount,
  ChannelAccountInput,
  ChannelDescriptor,
} from '../../electron/shared/contract';

interface ChannelAccountsState {
  accounts: ChannelAccount[];
  /** 渠道注册表镜像（主进程 adapter 自描述） */
  descriptors: ChannelDescriptor[];
  loaded: boolean;
  /** 最近一次加载失败的错误信息（null = 正常） */
  error: string | null;

  load: () => Promise<void>;
  save: (input: ChannelAccountInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  test: (id: string) => Promise<{ ok: boolean; message: string; browserOpened?: boolean; currentUrl?: string }>;
}

export const useChannelAccountsStore = create<ChannelAccountsState>((set, get) => ({
  accounts: [],
  descriptors: [],
  loaded: false,
  error: null,

  load: async () => {
    try {
      const [accounts, descriptors] = await Promise.all([
        bridge.channel.accountList(),
        bridge.channel.describeAll(),
      ]);
      set({ accounts, descriptors, loaded: true, error: null });
    } catch (err) {
      console.error('[channel-accounts] load failed:', err);
      set({
        loaded: true,
        error: err instanceof Error ? err.message : '渠道配置加载失败',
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

  test: async (id) => {
    // 统一登录测试入口：api 模式实调凭证，semi-auto 弹 BrowserView 轮询
    const result = await bridge.channel.testLogin(id);
    await get().load(); // 状态可能被主进程更新（connected/expired）
    return result;
  },
}));

/* ------------------------------ selectors ------------------------------ */

/** 按投放平台过滤账号（排期任务的平台 → 可用账号） */
export function selectAccountsByPlatform(
  accounts: ChannelAccount[],
  platform: ChannelAccount['platform']
): ChannelAccount[] {
  return accounts.filter((a) => a.platform === platform && a.status !== 'disabled');
}

/** 按平台取渠道自描述 */
export function selectDescriptor(
  descriptors: ChannelDescriptor[],
  platform: string
): ChannelDescriptor | undefined {
  return descriptors.find((d) => d.platform === platform);
}
