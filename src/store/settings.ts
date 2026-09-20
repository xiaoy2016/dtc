import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { bridge } from '@/lib/bridge';
import type { LLMProviderId } from '../../electron/shared/contract';
import { SECURE_KEY } from '../../electron/shared/secure-keys';

export interface AISettings {
  provider: LLMProviderId;
  /**
   * 迁移残留字段：早期版本把明文 Key 存在这里（明文落 store.json）。
   * 启动迁移到主进程加密区后即清空，之后恒为空，请勿再读写。
   */
  apiKey?: string;
  /** API Key 是否已配置（明文只存主进程加密区，渲染层只持有该标记） */
  apiKeyConfigured: boolean;
  /** 掩码预览，仅供设置页展示 */
  apiKeyPreview: string;
  model: string;
  baseUrl: string;
  temperature: number;
  maxTokens: number;
  /** 所属行业（进入系统时选择，用于 AI 运营规划定制策略） */
  industry: string;
}

export const PROVIDER_LABEL: Record<LLMProviderId, string> = {
  openai: 'OpenAI',
  deepseek: 'DeepSeek（推荐）',
  custom: '自定义（OpenAI 兼容）',
};

export const PROVIDER_DEFAULT_MODEL: Record<LLMProviderId, string> = {
  openai: 'gpt-4o-mini',
  deepseek: 'deepseek-chat',
  custom: 'deepseek-chat',
};

/** 统一持久化通道：Electron 下落在 userData/store.json，浏览器下落在 localStorage */
export const persistedStorage = createJSONStorage(() => ({
  getItem: (name: string) => bridge.store.get<string>(name),
  setItem: (name: string, value: string) => bridge.store.set(name, value),
  removeItem: (name: string) => bridge.store.remove(name),
}));

interface SettingsState {
  settings: AISettings;
  updateSettings: (patch: Partial<AISettings>) => void;
  setProvider: (provider: LLMProviderId) => void;
  /** 从主进程读取 Key 配置状态（只回「是否已配置 + 掩码」，不回明文） */
  loadKeyStatus: () => Promise<void>;
  /** 保存明文 Key：只经 IPC 写入主进程加密区，不进渲染层持久化状态 */
  saveApiKey: (key: string) => Promise<void>;
  clearApiKey: () => Promise<void>;
  /** 一次性迁移：存量明文 Key → 主进程加密区，随后清空持久化里的明文 */
  migrateLegacyApiKey: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      settings: {
        provider: 'deepseek',
        apiKey: '',
        apiKeyConfigured: false,
        apiKeyPreview: '',
        model: 'deepseek-chat',
        baseUrl: '',
        temperature: 0.3,
        maxTokens: 4096,
        industry: '',
      },

      updateSettings: (patch) =>
        set((s) => ({ settings: { ...s.settings, ...patch } })),

      setProvider: (provider) =>
        set((s) => ({
          settings: {
            ...s.settings,
            provider,
            model: PROVIDER_DEFAULT_MODEL[provider],
            baseUrl: provider === 'custom' ? s.settings.baseUrl : '',
          },
        })),

      loadKeyStatus: async () => {
        try {
          const { configured, preview } = await bridge.secure.get(SECURE_KEY.aiApiKey);
          set((s) => ({
            settings: {
              ...s.settings,
              apiKeyConfigured: configured,
              apiKeyPreview: configured ? preview : '',
            },
          }));
        } catch (err) {
          console.error('[settings] 读取 Key 配置状态失败:', err);
        }
      },

      saveApiKey: async (key) => {
        await bridge.secure.set(SECURE_KEY.aiApiKey, key.trim());
        await get().loadKeyStatus();
      },

      clearApiKey: async () => {
        await bridge.secure.remove(SECURE_KEY.aiApiKey);
        set((s) => ({
          settings: { ...s.settings, apiKeyConfigured: false, apiKeyPreview: '' },
        }));
      },

      migrateLegacyApiKey: async () => {
        const legacy = get().settings.apiKey?.trim();
        if (!legacy) return;
        await bridge.secure.set(SECURE_KEY.aiApiKey, legacy);
        // 明文不再留在渲染层持久化状态里
        set((s) => ({ settings: { ...s.settings, apiKey: '' } }));
        await get().loadKeyStatus();
      },
    }),
    {
      name: 'dtc-dms:settings',
      storage: persistedStorage,
    }
  )
);
