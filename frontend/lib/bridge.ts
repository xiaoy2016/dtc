import type { BridgeApi } from '../../client/shared/contract';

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
  browser: {
    open: async (url) => {
      window.open(url, '_blank', 'noopener');
    },
  },
  embedHost: {
    setBounds: async () => {},
  },
  browserctl: {
    sessionEnsure: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    sessionGet: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    sessionList: async () => ({ ok: true, data: [] }),
    sessionClose: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    navigate: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    getContent: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    screenshot: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    execute: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    scroll: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    click: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    waitUrl: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    back: async () => {
      throw new Error('浏览器模式不支持内嵌浏览器控制，请使用桌面端');
    },
    patrolStart: async () => {
      throw new Error('浏览器模式不支持巡视功能，请使用桌面端');
    },
    patrolStop: async () => ({ ok: true, data: true }),
    patrolStatus: async () => ({
      ok: true,
      data: {
        running: false,
        runId: null,
        index: 0,
        total: 0,
        round: 1,
        rounds: 1,
        detail: '空闲',
      },
    }),
  },
  b2b: {
    icpGet: async () => null,
    icpSave: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    sourceList: async () => [],
    sourceSave: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    sourceRemove: async () => {},
    sourceEnsureDefaults: async () => [],
    collect: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    cruise: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    cruiseHumanStep: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    cruiseStop: async () => true,
    companyList: async () => [],
    companyIgnore: async () => {},
    pushToCrm: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    pushOne: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
    resetWorkflow: async () => {
      throw new Error('浏览器模式不支持 B 端获客流水线，请使用桌面端');
    },
  },
  // B2B V3：浏览器模式降级（查询空集合，写入类抛错——与 b2b 同策略，不造假数据）
  b2bSites: {
    list: async () => [],
    upsert: async () => {
      throw new Error('浏览器模式不支持网站池写入，请使用桌面端');
    },
    remove: async () => {},
    toggle: async () => {
      throw new Error('浏览器模式不支持网站池写入，请使用桌面端');
    },
    ensureDefaults: async () => [],
  },
  b2bBlog: {
    list: async () => ({ items: [], total: 0 }),
    detail: async () => null,
    exportLogs: async () => {
      throw new Error('浏览器模式不支持日志导出，请使用桌面端');
    },
    purge: async () => ({ removed: 0 }),
    stats: async () => ({ actionCounts: {}, total: 0 }),
    feedback: async () => {},
    digestRecompute: async () => {
      throw new Error('浏览器模式不支持摘要重算，请在客户端中使用');
    },
  },
  b2bSession: {
    start: async () => {
      throw new Error('浏览器模式不支持自主巡航，请使用桌面端');
    },
    pause: async () => {
      throw new Error('浏览器模式不支持自主巡航，请使用桌面端');
    },
    resume: async () => {
      throw new Error('浏览器模式不支持自主巡航，请使用桌面端');
    },
    stop: async () => {
      throw new Error('浏览器模式不支持自主巡航，请使用桌面端');
    },
    status: async () => null,
    loginStates: async () => [],
  },
  // B2B V3 恢复决策：浏览器模式无引擎可恢复
  b2bCruiseRecovery: {
    list: async () => [],
    decide: async () => {
      throw new Error('浏览器模式不支持巡航恢复决策，请使用桌面端');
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
    opsPlanClear: async () => {},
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
      weeklyContacted: 0,
      last7DaysNew: [0, 0, 0, 0, 0, 0, 0],
    }),
  },
  commentEvidence: {
    attach: async () => {
      throw new Error('浏览器模式不支持截图证据留存，请使用桌面端');
    },
    list: async () => [],
    remove: async () => {},
  },
  followup: {
    add: async () => {
      throw new Error('浏览器模式不支持跟进记录写入，请使用桌面端');
    },
    listByLead: async () => [],
    due: async () => [],
    complete: async () => {
      throw new Error('浏览器模式不支持跟进完结，请使用桌面端');
    },
    remove: async () => {},
  },
  mining: {
    getConfig: async () => ({
      level: 'L1' as const,
      activeHours: [9, 21] as [number, number],
      dailyLimit: 30,
      minIntervalSec: 90,
      maxIntervalSec: 300,
    }),
    saveConfig: async () => {
      throw new Error('浏览器模式不支持自动化配置写入，请使用桌面端');
    },
    run: async () => {
      throw new Error('浏览器模式不支持自动挖掘，请使用桌面端');
    },
    cruiseStatus: async () => ({
      running: false,
      phase: 'idle' as const,
      detail: '空闲',
      targetsDone: 0,
      targetsTotal: 0,
      collected: 0,
      qualified: 0,
      failed: 0,
      shotsPending: 0,
      shotsDropped: 0,
    }),
    pullShots: async () => [],
    abort: async () => {},
    pendingActions: async () => [],
    dismissPending: async () => {},
    runEngagement: async () => {
      throw new Error('浏览器模式不支持自动互动，请使用桌面端');
    },
    confirmSend: async () => {
      throw new Error('浏览器模式不支持互动发送，请使用桌面端');
    },
    markContacted: async () => {
      throw new Error('浏览器模式不支持建联登记，请使用桌面端');
    },
    captureEvidence: async () => {
      throw new Error('浏览器模式不支持执行窗截图，请使用桌面端');
    },
    captchaState: async () => null,
    resolveCaptcha: async () => {},
    runSelfTest: async () => {
      throw new Error('浏览器模式不支持巡航自检，请使用桌面端');
    },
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
    sessionSnapshot: async (accountId: string) => ({
      accountId,
      platform: '',
      cookieCount: 0,
      domainCookieCount: 0,
      earliestExpiry: null,
      expiresInMs: null,
      verdict: 'none' as const,
      checkedAt: new Date().toISOString(),
    }),
    sessionProbe: async () => ({
      ok: false,
      loggedIn: false,
      message: '浏览器模式不支持会话探测，请使用桌面端',
    }),
    sessionClear: async () => ({
      ok: false,
      message: '浏览器模式不支持会话清理，请使用桌面端',
    }),
    browserPublishFill: async () => {
      throw new Error('浏览器模式不支持渠道发布脚本，请使用桌面端');
    },
    browserPublishSend: async () => {
      throw new Error('浏览器模式不支持渠道发布脚本，请使用桌面端');
    },
    publish: async () => ({ ok: false, message: '浏览器模式不支持渠道直投，请使用桌面端' }),
    openLoginWindow: async () => ({ ok: false, message: '浏览器模式不支持内嵌浏览器登录，请使用桌面端' }),
    closeLoginWindow: async () => ({ ok: false, message: '浏览器模式不支持' }),
    checkLoginStatus: async () => ({ loggedIn: false, reason: '浏览器模式不支持' }),
    listOpenLoginWindows: async () => [],
    // 发布记录：web 预览空列表兜底；写入类操作拒绝并提示（不落库不造假）
    publishRecordList: async () => [],
    publishRecordStart: async () => {
      throw new Error('浏览器模式不支持发布记录写入，请使用桌面端');
    },
    publishRecordAdvance: async () => {
      throw new Error('浏览器模式不支持发布记录写入，请使用桌面端');
    },
    publishRecordRemoveByItem: async () => {},
    publishRecordClear: async () => {},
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
  on: () => () => {},
};

export const bridge: BridgeApi = window.bridge ?? fallback;
export { isElectron };
