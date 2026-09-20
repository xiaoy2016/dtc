import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeApi } from './shared/contract';

const bridge: BridgeApi = {
  isElectron: true,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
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
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
    showItemInFolder: (p) => ipcRenderer.invoke('shell:showItemInFolder', p),
  },
  browser: {
    open: (url, title) => ipcRenderer.invoke('browser:open', url, title),
  },
  llm: {
    chat: (request) => ipcRenderer.invoke('llm:chat', request),
    abort: (signalId) => ipcRenderer.invoke('llm:abort', signalId),
  },
  ocr: {
    recognize: (base64) => ipcRenderer.invoke('ocr:recognize', base64),
    isAvailable: () => ipcRenderer.invoke('ocr:isAvailable'),
  },
  ops: {
    scheduleList: (query) => ipcRenderer.invoke('ops:scheduleList', query),
    scheduleGet: (id) => ipcRenderer.invoke('ops:scheduleGet', id),
    scheduleAdd: (item) => ipcRenderer.invoke('ops:scheduleAdd', item),
    scheduleUpdate: (id, patch) => ipcRenderer.invoke('ops:scheduleUpdate', id, patch),
    scheduleRemove: (id) => ipcRenderer.invoke('ops:scheduleRemove', id),
    scheduleClear: () => ipcRenderer.invoke('ops:scheduleClear'),
    planList: () => ipcRenderer.invoke('ops:planList'),
    planUpdate: (platform, patch) => ipcRenderer.invoke('ops:planUpdate', platform, patch),
    opsPlanGet: (weekStart) => ipcRenderer.invoke('ops:opsPlanGet', weekStart),
    opsPlanSave: (plan) => ipcRenderer.invoke('ops:opsPlanSave', plan),
    ticketLogList: (limit) => ipcRenderer.invoke('ops:ticketLogList', limit),
    ticketLogAdd: (title, platform) => ipcRenderer.invoke('ops:ticketLogAdd', title, platform),
    ticketLogClear: () => ipcRenderer.invoke('ops:ticketLogClear'),
    dbPath: () => ipcRenderer.invoke('ops:dbPath'),
  },
  lead: {
    list: (query) => ipcRenderer.invoke('lead:list', query),
    get: (id) => ipcRenderer.invoke('lead:get', id),
    upsert: (item) => ipcRenderer.invoke('lead:upsert', item),
    batchInsert: (items) => ipcRenderer.invoke('lead:batchInsert', items),
    update: (id, patch) => ipcRenderer.invoke('lead:update', id, patch),
    remove: (id) => ipcRenderer.invoke('lead:remove', id),
    clear: () => ipcRenderer.invoke('lead:clear'),
    count: () => ipcRenderer.invoke('lead:count'),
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
  channel: {
    describeAll: () => ipcRenderer.invoke('channel:describeAll'),
    accountList: () => ipcRenderer.invoke('channel:accountList'),
    accountSave: (input) => ipcRenderer.invoke('channel:accountSave', input),
    accountRemove: (id) => ipcRenderer.invoke('channel:accountRemove', id),
    testConnection: (id) => ipcRenderer.invoke('channel:testConnection', id),
    testLogin: (id) => ipcRenderer.invoke('channel:testLogin', id),
    publish: (id, payload) => ipcRenderer.invoke('channel:publish', id, payload),
    // 浏览器登录会话
    openLoginWindow: (id) => ipcRenderer.invoke('channel:openLoginWindow', id),
    closeLoginWindow: (id) => ipcRenderer.invoke('channel:closeLoginWindow', id),
    checkLoginStatus: (id) => ipcRenderer.invoke('channel:checkLoginStatus', id),
    listOpenLoginWindows: () => ipcRenderer.invoke('channel:listOpenLoginWindows'),
  },
  contract: {
    list: (query) => ipcRenderer.invoke('contract:list', query),
    get: (id) => ipcRenderer.invoke('contract:get', id),
    insert: (item) => ipcRenderer.invoke('contract:insert', item),
    update: (id, patch) => ipcRenderer.invoke('contract:update', id, patch),
    remove: (id) => ipcRenderer.invoke('contract:remove', id),
    clear: () => ipcRenderer.invoke('contract:clear'),
    count: () => ipcRenderer.invoke('contract:count'),
  },
  on: (channel, listener) => {
    const handler = (_: unknown, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
};

contextBridge.exposeInMainWorld('bridge', bridge);
