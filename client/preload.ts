import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeApi } from './shared/contract';

const bridge: BridgeApi = {
  isElectron: true,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  lifecycle: {
    preview: () => ipcRenderer.invoke('app:lifecyclePreview'),
    purge: () => ipcRenderer.invoke('app:lifecyclePurge'),
  },
  audit: {
    query: (query) => ipcRenderer.invoke('app:auditQuery', query),
  },
  backup: {
    list: () => ipcRenderer.invoke('app:backupList'),
    restore: (file) => ipcRenderer.invoke('app:restoreBackup', file),
  },
  notify: {
    push: (options) => ipcRenderer.invoke('notify:push', options),
  },
  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
    remove: (key) => ipcRenderer.invoke('store:remove', key),
    keys: () => ipcRenderer.invoke('store:keys'),
    clear: () => ipcRenderer.invoke('store:clear'),
  },
  secure: {
    get: (key) => ipcRenderer.invoke('secure:get', key),
    set: (key, value) => ipcRenderer.invoke('secure:set', key, value),
    remove: (key) => ipcRenderer.invoke('secure:remove', key),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },
  dialog: {
    openFile: (options) => ipcRenderer.invoke('dialog:openFile', options),
    saveFile: (options) => ipcRenderer.invoke('dialog:saveFile', options),
  },
  fs: {
    readText: (p) => ipcRenderer.invoke('fs:readText', p),
    writeText: (p, content) => ipcRenderer.invoke('fs:writeText', p, content),
    saveCoverImage: (base64) => ipcRenderer.invoke('fs:saveCoverImage', base64),
    readImageBase64: (p) => ipcRenderer.invoke('fs:readImageBase64', p),
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
    showItemInFolder: (p) => ipcRenderer.invoke('shell:showItemInFolder', p),
  },
  lead: {
    list: (query) => ipcRenderer.invoke('lead:list', query),
    get: (id) => ipcRenderer.invoke('lead:get', id),
    upsert: (item) => ipcRenderer.invoke('lead:upsert', item),
    batchInsert: (items) => ipcRenderer.invoke('lead:batchInsert', items),
    update: (id, patch) => ipcRenderer.invoke('lead:update', id, patch),
    reviewQuality: (id, review) => ipcRenderer.invoke('lead:reviewQuality', id, review),
    dupeList: (query) => ipcRenderer.invoke('lead:dupeList', query),
    dupeResolve: (id, action) => ipcRenderer.invoke('lead:dupeResolve', id, action),
    merge: (masterId, slaveId, opts) => ipcRenderer.invoke('lead:merge', masterId, slaveId, opts),
    undoMerge: (mergeId) => ipcRenderer.invoke('lead:undoMerge', mergeId),
    remove: (id) => ipcRenderer.invoke('lead:remove', id),
    clear: () => ipcRenderer.invoke('lead:clear'),
    count: () => ipcRenderer.invoke('lead:count'),
    convertToContract: (leadId, opts) =>
      ipcRenderer.invoke('lead:convertToContract', leadId, opts),
  },
  commentLead: {
    list: (query) => ipcRenderer.invoke('commentLead:list', query),
    get: (id) => ipcRenderer.invoke('commentLead:get', id),
    upsert: (items) => ipcRenderer.invoke('commentLead:upsert', items),
    advance: (id, toStage, logEntry) =>
      ipcRenderer.invoke('commentLead:advance', id, toStage, logEntry),
    setQuality: (id, quality, logEntry) =>
      ipcRenderer.invoke('commentLead:setQuality', id, quality, logEntry),
    linkLead: (id, leadId) => ipcRenderer.invoke('commentLead:linkLead', id, leadId),
    importAsLead: (commentLeadId, lead, logEntry) =>
      ipcRenderer.invoke('commentLead:importAsLead', commentLeadId, lead, logEntry),
    remove: (id) => ipcRenderer.invoke('commentLead:remove', id),
    stats: () => ipcRenderer.invoke('commentLead:stats'),
  },
  ticket: {
    list: (query) => ipcRenderer.invoke('ticket:list', query),
    get: (id) => ipcRenderer.invoke('ticket:get', id),
    insert: (item) => ipcRenderer.invoke('ticket:insert', item),
    update: (id, patch) => ipcRenderer.invoke('ticket:update', id, patch),
    remove: (id) => ipcRenderer.invoke('ticket:remove', id),
    advance: (id, newStatus, operator, notes, extraPatch) =>
      ipcRenderer.invoke('ticket:advance', id, newStatus, operator, notes, extraPatch),
    clear: () => ipcRenderer.invoke('ticket:clear'),
    count: () => ipcRenderer.invoke('ticket:count'),
  },
  contract: {
    list: (query) => ipcRenderer.invoke('contract:list', query),
    get: (id) => ipcRenderer.invoke('contract:get', id),
    insert: (item) => ipcRenderer.invoke('contract:insert', item),
    update: (id, patch) => ipcRenderer.invoke('contract:update', id, patch),
    advance: (id, toStatus, operator) =>
      ipcRenderer.invoke('contract:advance', id, toStatus, operator),
    remove: (id) => ipcRenderer.invoke('contract:remove', id),
    clear: () => ipcRenderer.invoke('contract:clear'),
    count: () => ipcRenderer.invoke('contract:count'),
  },
  cover: {
    generate: (title, platformLabel) => ipcRenderer.invoke('cover:generate', title, platformLabel),
  },
  /* 评论采集数据链（复核 · 批次历史 · 留存清理；执行通道 = 本地 Chrome 扩展，B 阶段接入） */
  rpa: {
    comments: (query) => ipcRenderer.invoke('rpa:comments', query),
    runs: (limit) => ipcRenderer.invoke('rpa:runs', limit),
    approve: (ids) => ipcRenderer.invoke('rpa:approve', ids),
    ignore: (ids) => ipcRenderer.invoke('rpa:ignore', ids),
    purge: (days) => ipcRenderer.invoke('rpa:purge', days),
  },
  on: (channel, listener) => {
    const handler = (_: unknown, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
};

contextBridge.exposeInMainWorld('bridge', bridge);
