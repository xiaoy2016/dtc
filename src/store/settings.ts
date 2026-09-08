import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { bridge } from '@/lib/bridge';
import type { LLMProviderId } from '../../electron/shared/contract';

export interface AISettings {
  provider: LLMProviderId;
  apiKey: string;
  model: string;
  baseUrl: string;
  temperature: number;
  maxTokens: number;
  /** 所属行业（进入系统时选择，用于 AI 运营规划定制策略） */
  industry: string;
}

export const PROVIDER_LABEL: Record<LLMProviderId, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  deepseek: 'DeepSeek（推荐）',
  custom: '自定义（OpenAI 兼容）',
};

export const PROVIDER_DEFAULT_MODEL: Record<LLMProviderId, string> = {
  gemini: 'gemini-2.5-flash',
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
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      settings: {
        provider: 'deepseek',
        apiKey: '',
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
    }),
    {
      name: 'dtc-dms:settings',
      storage: persistedStorage,
    }
  )
);
