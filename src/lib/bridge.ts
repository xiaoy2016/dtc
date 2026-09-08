import type { BridgeApi } from '../../electron/shared/contract';

declare global {
  interface Window {
    bridge?: BridgeApi;
  }
}

/**
 * 环境探测：Electron 桌面端由 preload 注入 window.bridge。
 * 纯浏览器（npm run dev:web）下走下面的降级实现，UI 与数据流保持一致。
 */
const isElectron = Boolean(window.bridge?.isElectron);

const memory = new Map<string, string>();

const webStore = {
  async get<T>(key: string): Promise<T | null> {
    const raw = window.localStorage.getItem(key) ?? memory.get(key) ?? null;
    return raw ? (JSON.parse(raw) as T) : null;
  },
  async set<T>(key: string, value: T): Promise<void> {
    const raw = JSON.stringify(value);
    window.localStorage.setItem(key, raw);
    memory.set(key, raw);
  },
  async remove(key: string): Promise<void> {
    window.localStorage.removeItem(key);
    memory.delete(key);
  },
  async keys(): Promise<string[]> {
    return Object.keys(window.localStorage);
  },
  async clear(): Promise<void> {
    memory.clear();
  },
};

const fallback: BridgeApi = {
  isElectron: false,
  getAppInfo: async () => ({
    name: '智客 DTC',
    version: '0.1.0',
    platform: 'browser' as NodeJS.Platform,
    arch: 'web',
    electron: '-',
    chrome: '-',
    node: '-',
    userDataPath: '-',
    isPackaged: false,
  }),
  store: webStore,
  window: {
    minimize: async () => {},
    toggleMaximize: async () => {},
    close: async () => {},
    isMaximized: async () => false,
  },
  dialog: {
    openFile: async () => [],
    saveFile: async () => null,
  },
  fs: {
    readText: async () => '',
    writeText: async () => {},
  },
  shell: {
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener');
    },
    showItemInFolder: async () => {},
  },
  browser: {
    open: async (url) => {
      window.open(url, '_blank', 'noopener');
    },
  },
  llm: {
    chat: async () => {
      throw new Error(
        '浏览器模式下无法直接调用模型服务（受 CORS 限制），请使用桌面端：npm run dev'
      );
    },
    abort: async () => {},
  },
  ocr: {
    recognize: async () => {
      throw new Error('浏览器模式不支持本地 OCR，请使用桌面端');
    },
    isAvailable: async () => ({
      available: false,
      reason: '浏览器模式不支持本地 OCR，请使用桌面端',
    }),
  },
  ops: {
    scheduleList: async () => [],
    scheduleGet: async () => null,
    scheduleAdd: async (item) => ({ id: item.id }),
    scheduleUpdate: async () => {},
    scheduleRemove: async () => {},
    scheduleClear: async () => {},
    planList: async () => [],
    planUpdate: async () => {},
    opsPlanGet: async () => null,
    opsPlanSave: async () => {},
    ticketLogList: async () => [],
    ticketLogAdd: async () => {},
    ticketLogClear: async () => {},
    dbPath: async () => '-',
  },
  channel: {
    describeAll: async () => [],
    accountList: async () => [],
    accountSave: async (input) => ({ id: input.id ?? 'web' }),
    accountRemove: async () => {},
    testConnection: async () => ({
      ok: false,
      message: '浏览器模式不支持渠道直投，请使用桌面端',
    }),
    publish: async () => ({ ok: false, message: '浏览器模式不支持渠道直投，请使用桌面端' }),
  },
  on: () => () => {},
};

export const bridge: BridgeApi = window.bridge ?? fallback;
export { isElectron };
