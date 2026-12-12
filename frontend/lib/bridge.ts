import type { BridgeApi } from '../../client/shared/contract/bridge';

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
  lifecycle: {
    // 浏览器模式无本地库，恒为空清单
    preview: async () => ({
      cutoffs: { raw: '', digest: '', session: '', audit: '' },
      counts: { rawLogs: 0, evidenceRows: 0, evidenceFiles: 0, digests: 0, sessions: 0, checkpoints: 0, audit: 0 },
      totalRows: 0,
      totalFiles: 0,
    }),
    purge: async () => ({
      counts: { rawLogs: 0, evidenceRows: 0, evidenceFiles: 0, digests: 0, sessions: 0, checkpoints: 0, audit: 0 },
      deletedFiles: [],
      purgedAt: new Date().toISOString(),
    }),
  },
  audit: {
    // 浏览器模式无本地审计日志
    query: async () => [],
  },
  backup: {
    // 浏览器模式无本地库与备份
    list: async () => [],
    restore: async () => {
      throw new Error('浏览器模式不支持备份恢复，请使用桌面端');
    },
  },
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
    saveCoverImage: async () => '',
    readImageBase64: async () => '',
  },
  shell: {
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener');
    },
    showItemInFolder: async () => {},
  },
  actionTask: {
    list: async () => [],
    update: async () => {
      throw new Error('浏览器模式不支持行动任务状态更新，请使用桌面端');
    },
  },
  campaign: {
    list: async () => [],
    upsert: async () => {
      throw new Error('浏览器模式不支持获客意图下发，请使用桌面端');
    },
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
    // 浏览器模式不支持成交转化（涉及主进程事务与 SQLite），与评论线索推进同策略
    convertToContract: async () => {
      throw new Error('浏览器模式不支持线索成交转化，请使用桌面端');
    },
    // 浏览器模式不支持质量复核（写 SQLite）
    reviewQuality: async () => {
      throw new Error('浏览器模式不支持线索质量复核，请使用桌面端');
    },
    // 浏览器模式不支持去重复核队列（读 SQLite）
    dupeList: async () => [],
    dupeResolve: async () => {
      throw new Error('浏览器模式不支持去重复核处置，请使用桌面端');
    },
    merge: async () => {
      throw new Error('浏览器模式不支持线索合并，请使用桌面端');
    },
    undoMerge: async () => {
      throw new Error('浏览器模式不支持撤销合并，请使用桌面端');
    },
  },
  commentLead: {
    list: async () => [],
    get: async () => null,
    upsert: async () => ({ created: 0, updated: 0, records: [] }),
    // 浏览器模式不支持阶段推进：必须抛错由调用方 Toast（与工单 advance 同策略）
    advance: async () => {
      throw new Error('浏览器模式不支持评论线索推进，请使用桌面端');
    },
    // 浏览器模式不支持人工质检标记（T-AC-007 mark_lead 落库通道）
    setQuality: async () => {
      throw new Error('浏览器模式不支持评论线索质量标记，请使用桌面端');
    },
    linkLead: async () => {
      throw new Error('浏览器模式不支持评论线索转线索，请使用桌面端');
    },
    importAsLead: async () => {
      throw new Error('浏览器模式不支持评论线索转线索，请使用桌面端');
    },
    remove: async () => {},
    stats: async () => ({
      stageCounts: { New: 0, Replied: 0, Messaged: 0, Contacted: 0, Imported: 0, Discarded: 0 },
      platformCounts: {},
      byQuality: { pending_review: 0, verified: 0, invalid: 0, duplicate: 0 },
      weeklyContacted: 0,
      last7DaysNew: [0, 0, 0, 0, 0, 0, 0],
    }),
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
  cover: {
    generate: async () => ({
      ok: false,
      message: '浏览器模式不支持生成封面图，请使用桌面端',
    }),
  },
  contract: {
    list: async () => [],
    get: async () => null,
    insert: async (item) => ({ id: item.id ?? 'web' }),
    update: async () => {},
    advance: async () => {
      throw new Error('浏览器模式不支持合同状态推进，请使用桌面端');
    },
    remove: async () => {},
    clear: async () => {},
    count: async () => 0,
  },
  collect: {
    // 浏览器模式无本地库，恒为空清单
    tasks: async () => [],
    taskStatus: async () => {
      throw new Error('浏览器模式不支持采集任务详情，请使用桌面端');
    },
    rules: async () => [],
    dataset: async () => ({ count: 0, records: [] }),
    trace: async () => {
      throw new Error('浏览器模式不支持采集溯源查询，请使用桌面端');
    },
    evidenceRead: async () => {
      throw new Error('浏览器模式不支持读取原文截图，请使用桌面端');
    },
    evidenceOpen: async () => {
      throw new Error('浏览器模式不支持打开原文截图，请使用桌面端');
    },
  },
  log: {
    // 浏览器模式无主进程日志文件，写 console；读回恒为空（保持契约一致）
    write: async (level, scope, step, data, opId, traceId, bizId) => {
      const line = `[${level}] ${scope} | ${step}${bizId ? ` | biz=${bizId}` : ''}${traceId ? ` | trace=${traceId}` : ''}${opId ? ` | op=${opId}` : ''}`;
      if (level === 'ERROR') console.error(line, data ?? '');
      else console.info(line, data ?? '');
      return { written: false, duplicate: false, opId: opId ?? '', traceId: traceId ?? '', bizId: bizId ?? '' };
    },
    read: async () => '',
    files: async () => [],
    dir: async () => '',
    newTraceId: () => `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  },
};

export const bridge: BridgeApi = window.bridge ?? fallback;
export { isElectron };
