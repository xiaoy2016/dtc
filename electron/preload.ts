import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeApi } from './shared/contract';

const bridge: BridgeApi = {
  isElectron: true,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
    remove: (key) => ipcRenderer.invoke('store:remove', key),
    keys: () => ipcRenderer.invoke('store:keys'),
    clear: () => ipcRenderer.invoke('store:clear'),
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
  channel: {
    describeAll: () => ipcRenderer.invoke('channel:describeAll'),
    accountList: () => ipcRenderer.invoke('channel:accountList'),
    accountSave: (input) => ipcRenderer.invoke('channel:accountSave', input),
    accountRemove: (id) => ipcRenderer.invoke('channel:accountRemove', id),
    testConnection: (id) => ipcRenderer.invoke('channel:testConnection', id),
    publish: (id, payload) => ipcRenderer.invoke('channel:publish', id, payload),
  },
  on: (channel, listener) => {
    const handler = (_: unknown, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
};

contextBridge.exposeInMainWorld('bridge', bridge);
