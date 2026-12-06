import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { bridge } from '@/lib/bridge';

/**
 * v11 零密钥化：AI Provider/模型/API Key 体系已随设置页删除（v11/03 §5）。
 * AI 能力统一由 WorkBuddy 承载（经 MCP 操控客户端）。
 * 本 store 仅保留「所属行业」等本地偏好，供 App/Onboarding/TabNav 使用。
 */

export interface AppSettings {
  /** 所属行业（进入系统时选择，用于获客策略定制） */
  industry: string;
}

/** 统一持久化通道：Electron 下落在 userData/store.json，浏览器下落在 localStorage */
export const persistedStorage = createJSONStorage(() => ({
  getItem: (name: string) => bridge.store.get<string>(name),
  setItem: (name: string, value: string) => bridge.store.set(name, value),
  removeItem: (name: string) => bridge.store.remove(name),
}));

interface SettingsState {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      settings: {
        industry: '',
      },

      updateSettings: (patch) =>
        set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: 'dtc-dms:settings',
      storage: persistedStorage,
    }
  )
);
