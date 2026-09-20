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
    // set 是 localStorage + memory 双写，keys 必须合并两处并去重
    return Array.from(new Set([...Object.keys(window.localStorage), ...memory.keys()]));
  },
  async clear(): Promise<void> {
    // 与 set 的双写对称：两边都要清，否则会出现「清不掉」的脏数据
    window.localStorage.clear();
    memory.clear();
  },
};

const fallback: BridgeApi = {
  isElectron: false,
  notify: {
    push: async () => false,
  },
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
  secure: {
    get: async () => ({ configured: false, preview: '' }),
    set: async () => {
      throw new Error('浏览器模式不支持加密存储，请使用桌面端');
    },
    remove: async () => {},
  },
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
  lead: {
    list: async () => [],
    get: async () => null,
    upsert: async (item) => ({ id: item.id }),
    batchInsert: async (items) => items.map((i) => i.id),
    update: async () => {},
    remove: async () => {},
    clear: async () => {},
    count: async () => 0,
  },
  ticket: {
    list: async () => [],
    get: async () => null,
    insert: async (item) => ({ id: item.id ?? 'web-fallback' }),
    update: async () => {},
    remove: async () => {},
    // 浏览器模式不支持工单推进：必须抛错由调用方 Toast，
    // 不能返回 null 冒充 TicketAdvanceResult（会把 null 写进 items 导致渲染崩溃）
    advance: async () => {
      throw new Error('浏览器模式不支持工单状态推进，请使用桌面端');
    },
    clear: async () => {},
    count: async () => 0,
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
    testLogin: async () => ({
      ok: false,
      message: '浏览器模式不支持内嵌浏览器登录，请使用桌面端',
    }),
    publish: async () => ({ ok: false, message: '浏览器模式不支持渠道直投，请使用桌面端' }),
    openLoginWindow: async () => ({ ok: false, message: '浏览器模式不支持内嵌浏览器登录，请使用桌面端' }),
    closeLoginWindow: async () => ({ ok: false, message: '浏览器模式不支持' }),
    checkLoginStatus: async () => ({ loggedIn: false, reason: '浏览器模式不支持' }),
    listOpenLoginWindows: async () => [],
  },
  contract: {
    list: async () => [],
    get: async () => null,
    insert: async (item) => ({ id: item.id ?? 'web' }),
    update: async () => {},
    remove: async () => {},
    clear: async () => {},
    count: async () => 0,
  },
  on: () => () => {},
};

export const bridge: BridgeApi = window.bridge ?? fallback;
export { isElectron };
