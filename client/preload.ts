/**
 * 渲染层桥 —— contextBridge 暴露唯一入口 window.bridge（契约：shared/contract.ts BridgeApi）。
 *
 * 8 层架构（2026-12-11 重构）：通道字符串改从 ipc/channel/ 常量引用（单一来源，
 * 与 handler 同源，禁止散落字面量）；invoke 载荷统一为单个对象（与 ipc/validator/
 * 边界校验对齐）。渲染层调用 bridge.* 的 API 形状不变，本文件只做载荷适配。
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeApi } from './shared/contract/bridge';
import { STORE_GET, STORE_SET, STORE_REMOVE, STORE_KEYS, STORE_CLEAR, SECURE_GET, SECURE_SET, SECURE_REMOVE } from './ipc/channel/store.channel';
import {
  NOTIFY_PUSH, APP_INFO,
  WINDOW_MINIMIZE, WINDOW_TOGGLE_MAXIMIZE, WINDOW_CLOSE, WINDOW_IS_MAXIMIZED,
  DIALOG_OPEN_FILE, DIALOG_SAVE_FILE,
  FS_READ_TEXT, FS_WRITE_TEXT, FS_SAVE_COVER_IMAGE, FS_READ_IMAGE_BASE64,
  SHELL_OPEN_EXTERNAL, SHELL_SHOW_ITEM_IN_FOLDER,
  APP_LIFECYCLE_PREVIEW, APP_LIFECYCLE_PURGE, APP_AUDIT_QUERY, APP_BACKUP_LIST, APP_RESTORE_BACKUP,
  COVER_GENERATE,
} from './ipc/channel/system.channel';
import {
  LEAD_LIST, LEAD_GET, LEAD_UPSERT, LEAD_BATCH_INSERT, LEAD_DUPE_LIST, LEAD_DUPE_RESOLVE,
  LEAD_MERGE, LEAD_UNDO_MERGE, LEAD_UPDATE, LEAD_REVIEW_QUALITY, LEAD_REMOVE,
  LEAD_CONVERT_TO_CONTRACT, LEAD_CLEAR, LEAD_COUNT,
} from './ipc/channel/leads.channel';
import {
  TICKET_LIST, TICKET_GET, TICKET_INSERT, TICKET_UPDATE, TICKET_REMOVE,
  TICKET_ADVANCE, TICKET_CLEAR, TICKET_COUNT,
} from './ipc/channel/tickets.channel';
import {
  CONTRACT_LIST, CONTRACT_GET, CONTRACT_INSERT, CONTRACT_UPDATE, CONTRACT_ADVANCE,
  CONTRACT_REMOVE, CONTRACT_CLEAR, CONTRACT_COUNT,
} from './ipc/channel/contracts.channel';
import { ACTION_TASK_LIST, ACTION_TASK_UPDATE } from './ipc/channel/action-tasks.channel';
import { CAMPAIGN_LIST, CAMPAIGN_UPSERT } from './ipc/channel/campaigns.channel';
import {
  COMMENT_LEAD_LIST, COMMENT_LEAD_GET, COMMENT_LEAD_UPSERT, COMMENT_LEAD_ADVANCE,
  COMMENT_LEAD_SET_QUALITY, COMMENT_LEAD_LINK_LEAD, COMMENT_LEAD_IMPORT_AS_LEAD,
  COMMENT_LEAD_REMOVE, COMMENT_LEAD_STATS,
} from './ipc/channel/comment-leads.channel';
import {
  COLLECT_TASKS, COLLECT_TASK_STATUS, COLLECT_RULES, COLLECT_DATASET,
  COLLECT_TRACE, COLLECT_EVIDENCE_READ, COLLECT_EVIDENCE_OPEN,
} from './ipc/channel/collect.channel';
import { LOG_WRITE, LOG_READ, LOG_FILES, LOG_DIR } from './ipc/channel/log.channel';

const bridge: BridgeApi = {
  isElectron: true,
  getAppInfo: () => ipcRenderer.invoke(APP_INFO),
  lifecycle: {
    preview: () => ipcRenderer.invoke(APP_LIFECYCLE_PREVIEW),
    purge: () => ipcRenderer.invoke(APP_LIFECYCLE_PURGE),
  },
  audit: {
    query: (query) => ipcRenderer.invoke(APP_AUDIT_QUERY, { query }),
  },
  backup: {
    list: () => ipcRenderer.invoke(APP_BACKUP_LIST),
    restore: (file) => ipcRenderer.invoke(APP_RESTORE_BACKUP, { backupFile: file }),
  },
  notify: {
    push: (options) => ipcRenderer.invoke(NOTIFY_PUSH, options),
  },
  store: {
    get: (key) => ipcRenderer.invoke(STORE_GET, { key }),
    set: (key, value) => ipcRenderer.invoke(STORE_SET, { key, value }),
    remove: (key) => ipcRenderer.invoke(STORE_REMOVE, { key }),
    keys: () => ipcRenderer.invoke(STORE_KEYS),
    clear: () => ipcRenderer.invoke(STORE_CLEAR),
  },
  secure: {
    get: (key) => ipcRenderer.invoke(SECURE_GET, { key }),
    set: (key, value) => ipcRenderer.invoke(SECURE_SET, { key, value }),
    remove: (key) => ipcRenderer.invoke(SECURE_REMOVE, { key }),
  },
  window: {
    minimize: () => ipcRenderer.invoke(WINDOW_MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(WINDOW_TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(WINDOW_CLOSE),
    isMaximized: () => ipcRenderer.invoke(WINDOW_IS_MAXIMIZED),
  },
  dialog: {
    openFile: (options) => ipcRenderer.invoke(DIALOG_OPEN_FILE, { options }),
    saveFile: (options) => ipcRenderer.invoke(DIALOG_SAVE_FILE, { options }),
  },
  fs: {
    readText: (p) => ipcRenderer.invoke(FS_READ_TEXT, { path: p }),
    writeText: (p, content) => ipcRenderer.invoke(FS_WRITE_TEXT, { path: p, content }),
    saveCoverImage: (base64) => ipcRenderer.invoke(FS_SAVE_COVER_IMAGE, { base64 }),
    readImageBase64: (p) => ipcRenderer.invoke(FS_READ_IMAGE_BASE64, { path: p }),
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke(SHELL_OPEN_EXTERNAL, { url }),
    showItemInFolder: (p) => ipcRenderer.invoke(SHELL_SHOW_ITEM_IN_FOLDER, { path: p }),
  },
  actionTask: {
    list: (query) => ipcRenderer.invoke(ACTION_TASK_LIST, { query }),
    update: (id, patch) => ipcRenderer.invoke(ACTION_TASK_UPDATE, { id, patch }),
  },
  campaign: {
    list: (query) => ipcRenderer.invoke(CAMPAIGN_LIST, { query }),
    upsert: (input) => ipcRenderer.invoke(CAMPAIGN_UPSERT, input),
  },
  lead: {
    list: (query) => ipcRenderer.invoke(LEAD_LIST, { query }),
    get: (id) => ipcRenderer.invoke(LEAD_GET, { id }),
    upsert: (item) => ipcRenderer.invoke(LEAD_UPSERT, { item }),
    batchInsert: (items) => ipcRenderer.invoke(LEAD_BATCH_INSERT, { items }),
    update: (id, patch) => ipcRenderer.invoke(LEAD_UPDATE, { id, patch }),
    reviewQuality: (id, review) => ipcRenderer.invoke(LEAD_REVIEW_QUALITY, { id, review }),
    dupeList: (query) => ipcRenderer.invoke(LEAD_DUPE_LIST, { query }),
    dupeResolve: (id, action) => ipcRenderer.invoke(LEAD_DUPE_RESOLVE, { id, action }),
    merge: (masterId, slaveId, opts) => ipcRenderer.invoke(LEAD_MERGE, { masterId, slaveId, opts }),
    undoMerge: (mergeId) => ipcRenderer.invoke(LEAD_UNDO_MERGE, { mergeId }),
    remove: (id) => ipcRenderer.invoke(LEAD_REMOVE, { id }),
    clear: () => ipcRenderer.invoke(LEAD_CLEAR),
    count: () => ipcRenderer.invoke(LEAD_COUNT),
    convertToContract: (leadId, opts) =>
      ipcRenderer.invoke(LEAD_CONVERT_TO_CONTRACT, { leadId, ...opts }),
  },
  commentLead: {
    list: (query) => ipcRenderer.invoke(COMMENT_LEAD_LIST, { query }),
    get: (id) => ipcRenderer.invoke(COMMENT_LEAD_GET, { id }),
    upsert: (items) => ipcRenderer.invoke(COMMENT_LEAD_UPSERT, { items }),
    advance: (id, toStage, logEntry) =>
      ipcRenderer.invoke(COMMENT_LEAD_ADVANCE, { id, toStage, logEntry }),
    setQuality: (id, quality, logEntry) =>
      ipcRenderer.invoke(COMMENT_LEAD_SET_QUALITY, { id, quality, logEntry }),
    linkLead: (id, leadId) => ipcRenderer.invoke(COMMENT_LEAD_LINK_LEAD, { id, leadId }),
    importAsLead: (commentLeadId, lead, logEntry) =>
      ipcRenderer.invoke(COMMENT_LEAD_IMPORT_AS_LEAD, { commentLeadId, lead, logEntry }),
    remove: (id) => ipcRenderer.invoke(COMMENT_LEAD_REMOVE, { id }),
    stats: () => ipcRenderer.invoke(COMMENT_LEAD_STATS),
  },
  ticket: {
    list: (query) => ipcRenderer.invoke(TICKET_LIST, { query }),
    get: (id) => ipcRenderer.invoke(TICKET_GET, { id }),
    insert: (item) => ipcRenderer.invoke(TICKET_INSERT, { item }),
    update: (id, patch) => ipcRenderer.invoke(TICKET_UPDATE, { id, patch }),
    remove: (id) => ipcRenderer.invoke(TICKET_REMOVE, { id }),
    advance: (id, newStatus, operator, notes, extraPatch) =>
      ipcRenderer.invoke(TICKET_ADVANCE, { id, newStatus, operator, notes, extraPatch }),
    clear: () => ipcRenderer.invoke(TICKET_CLEAR),
    count: () => ipcRenderer.invoke(TICKET_COUNT),
  },
  contract: {
    list: (query) => ipcRenderer.invoke(CONTRACT_LIST, { query }),
    get: (id) => ipcRenderer.invoke(CONTRACT_GET, { id }),
    insert: (item) => ipcRenderer.invoke(CONTRACT_INSERT, { item }),
    update: (id, patch) => ipcRenderer.invoke(CONTRACT_UPDATE, { id, patch }),
    advance: (id, toStatus, operator) =>
      ipcRenderer.invoke(CONTRACT_ADVANCE, { id, toStatus, operator }),
    remove: (id) => ipcRenderer.invoke(CONTRACT_REMOVE, { id }),
    clear: () => ipcRenderer.invoke(CONTRACT_CLEAR),
    count: () => ipcRenderer.invoke(CONTRACT_COUNT),
  },
  cover: {
    generate: (title, platformLabel) => ipcRenderer.invoke(COVER_GENERATE, { title, platformLabel }),
  },
  /* 采集执行台（只读：任务 + 采集产物 + 全链溯源；采集触发走 MCP 工具面） */
  collect: {
    tasks: (limit) => ipcRenderer.invoke(COLLECT_TASKS, { limit }),
    taskStatus: (taskId) => ipcRenderer.invoke(COLLECT_TASK_STATUS, { taskId }),
    rules: () => ipcRenderer.invoke(COLLECT_RULES),
    dataset: (query) => ipcRenderer.invoke(COLLECT_DATASET, { query }),
    trace: (input) => ipcRenderer.invoke(COLLECT_TRACE, input),
    evidenceRead: (file) => ipcRenderer.invoke(COLLECT_EVIDENCE_READ, { file }),
    evidenceOpen: (file) => ipcRenderer.invoke(COLLECT_EVIDENCE_OPEN, { file }),
  },
  /* v2 全局运行日志：前端组件与内部模块统一经此写盘（主进程单例 + SQLite 幂等 + traceId） */
  log: {
    write: (level, scope, step, data, opId, traceId, bizId) =>
      ipcRenderer.invoke(LOG_WRITE, { level, scope, step, data, opId, traceId, bizId }),
    read: (opts) => ipcRenderer.invoke(LOG_READ, { opts }),
    files: () => ipcRenderer.invoke(LOG_FILES),
    dir: () => ipcRenderer.invoke(LOG_DIR),
    newTraceId: () => {
      // 本地生成，纯 JS 无 Node 依赖（与主进程同格式）
      return `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    },
  },
};

contextBridge.exposeInMainWorld('bridge', bridge);
