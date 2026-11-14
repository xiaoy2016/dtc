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
  browser: {
    open: (url, title) => ipcRenderer.invoke('browser:open', url, title),
  },
  embedHost: {
    setBounds: (rect) => ipcRenderer.invoke('embed-host:bounds', rect),
  },
  browserctl: {
    sessionEnsure: (opts) => ipcRenderer.invoke('browserctl:sessionEnsure', opts),
    sessionGet: (id) => ipcRenderer.invoke('browserctl:sessionGet', id),
    sessionList: () => ipcRenderer.invoke('browserctl:sessionList'),
    sessionClose: (id) => ipcRenderer.invoke('browserctl:sessionClose', id),
    navigate: (id, url, opts) => ipcRenderer.invoke('browserctl:navigate', id, url, opts),
    getContent: (id, opts) => ipcRenderer.invoke('browserctl:getContent', id, opts),
    screenshot: (id) => ipcRenderer.invoke('browserctl:screenshot', id),
    execute: (id, code) => ipcRenderer.invoke('browserctl:execute', id, code),
    scroll: (id, px) => ipcRenderer.invoke('browserctl:scroll', id, px),
    click: (id, selector, opts) => ipcRenderer.invoke('browserctl:click', id, selector, opts),
    waitUrl: (id, pattern, timeoutMs) => ipcRenderer.invoke('browserctl:waitUrl', id, pattern, timeoutMs),
    back: (id) => ipcRenderer.invoke('browserctl:back', id),
    patrolStart: (options) => ipcRenderer.invoke('browserctl:patrolStart', options),
    patrolStop: () => ipcRenderer.invoke('browserctl:patrolStop'),
    patrolStatus: () => ipcRenderer.invoke('browserctl:patrolStatus'),
  },
  b2b: {
    icpGet: () => ipcRenderer.invoke('b2b:icpGet'),
    icpSave: (profile) => ipcRenderer.invoke('b2b:icpSave', profile),
    sourceList: () => ipcRenderer.invoke('b2b:sourceList'),
    sourceSave: (source) => ipcRenderer.invoke('b2b:sourceSave', source),
    sourceRemove: (id) => ipcRenderer.invoke('b2b:sourceRemove', id),
    sourceEnsureDefaults: () => ipcRenderer.invoke('b2b:sourceEnsureDefaults'),
    collect: () => ipcRenderer.invoke('b2b:collect'),
    cruise: (input) => ipcRenderer.invoke('b2b:cruise', input),
    cruiseHumanStep: (input) => ipcRenderer.invoke('b2b:cruiseHumanStep', input),
    cruiseStop: () => ipcRenderer.invoke('b2b:cruiseStop'),
    companyList: (query) => ipcRenderer.invoke('b2b:companyList', query),
    companyIgnore: (id) => ipcRenderer.invoke('b2b:companyIgnore', id),
    pushToCrm: (minScore) => ipcRenderer.invoke('b2b:pushToCrm', minScore),
    pushOne: (id) => ipcRenderer.invoke('b2b:pushOne', id),
    resetWorkflow: () => ipcRenderer.invoke('b2b:resetWorkflow'),
  },
  // B2B V3：网站池 / 浏览日志 / 巡航会话（WP-01 契约先行，主进程 WP-02/03/08 逐个实装）
  b2bSites: {
    list: () => ipcRenderer.invoke('b2b:sites.list'),
    upsert: (site) => ipcRenderer.invoke('b2b:sites.upsert', site),
    remove: (id) => ipcRenderer.invoke('b2b:sites.remove', id),
    toggle: (id, enabled) => ipcRenderer.invoke('b2b:sites.toggle', id, enabled),
    ensureDefaults: () => ipcRenderer.invoke('b2b:sites.ensureDefaults'),
  },
  b2bBlog: {
    list: (query) => ipcRenderer.invoke('b2b:blog.list', query),
    detail: (id) => ipcRenderer.invoke('b2b:blog.detail', id),
    exportLogs: (opts) => ipcRenderer.invoke('b2b:blog.export', opts),
    purge: (retentionDays) => ipcRenderer.invoke('b2b:blog.purge', retentionDays),
    stats: (query) => ipcRenderer.invoke('b2b:blog.stats', query),
    feedback: (id, fb) => ipcRenderer.invoke('b2b:blog.feedback', id, fb),
    digestRecompute: (digestId, ai) => ipcRenderer.invoke('b2b:digestRecompute', digestId, ai),
  },
  b2bSession: {
    start: (input) => ipcRenderer.invoke('b2b:session.start', input),
    pause: () => ipcRenderer.invoke('b2b:session.pause'),
    resume: () => ipcRenderer.invoke('b2b:session.resume'),
    stop: () => ipcRenderer.invoke('b2b:session.stop'),
    status: () => ipcRenderer.invoke('b2b:session.status'),
    loginStates: () => ipcRenderer.invoke('b2b:session.loginStates'),
  },
  b2bCruiseRecovery: {
    list: () => ipcRenderer.invoke('b2b:cruiseRecoveryList'),
    decide: (mode, webContentsId) => ipcRenderer.invoke('b2b:cruiseRecover', mode, webContentsId),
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
    opsPlanClear: () => ipcRenderer.invoke('ops:opsPlanClear'),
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
    linkLead: (id, leadId) => ipcRenderer.invoke('commentLead:linkLead', id, leadId),
    importAsLead: (commentLeadId, lead, logEntry) =>
      ipcRenderer.invoke('commentLead:importAsLead', commentLeadId, lead, logEntry),
    remove: (id) => ipcRenderer.invoke('commentLead:remove', id),
    stats: () => ipcRenderer.invoke('commentLead:stats'),
  },
  commentEvidence: {
    attach: (leadId, base64, opts) =>
      ipcRenderer.invoke('commentEvidence:attach', leadId, base64, opts),
    list: (leadId) => ipcRenderer.invoke('commentEvidence:list', leadId),
    remove: (id) => ipcRenderer.invoke('commentEvidence:remove', id),
  },
  followup: {
    add: (input) => ipcRenderer.invoke('followup:add', input),
    listByLead: (leadId) => ipcRenderer.invoke('followup:listByLead', leadId),
    due: () => ipcRenderer.invoke('followup:due'),
    complete: (id) => ipcRenderer.invoke('followup:complete', id),
    remove: (id) => ipcRenderer.invoke('followup:remove', id),
  },
  mining: {
    getConfig: () => ipcRenderer.invoke('mining:getConfig'),
    saveConfig: (config) => ipcRenderer.invoke('mining:saveConfig', config),
    run: (input) => ipcRenderer.invoke('mining:run', input),
    cruiseStatus: () => ipcRenderer.invoke('mining:cruiseStatus'),
    pullShots: () => ipcRenderer.invoke('mining:pullShots'),
    abort: () => ipcRenderer.invoke('mining:abort'),
    pendingActions: () => ipcRenderer.invoke('mining:pendingActions'),
    dismissPending: (id, kind) => ipcRenderer.invoke('mining:dismissPending', id, kind),
    runEngagement: () => ipcRenderer.invoke('mining:runEngagement'),
    confirmSend: (id, kind, text) => ipcRenderer.invoke('mining:confirmSend', id, kind, text),
    markContacted: (id, contact) => ipcRenderer.invoke('mining:markContacted', id, contact),
    captureEvidence: (leadId) => ipcRenderer.invoke('mining:captureEvidence', leadId),
    captchaState: () => ipcRenderer.invoke('mining:captchaState'),
    resolveCaptcha: () => ipcRenderer.invoke('mining:resolveCaptcha'),
    runSelfTest: () => ipcRenderer.invoke('mining:runSelfTest'),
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
    // OP-26 会话监控 / 维护
    sessionSnapshot: (accountId) => ipcRenderer.invoke('channel:sessionSnapshot', accountId),
    sessionProbe: (accountId) => ipcRenderer.invoke('channel:sessionProbe', accountId),
    sessionClear: (accountId) => ipcRenderer.invoke('channel:sessionClear', accountId),
    // OP-24 渠道发布脚本（半自动架构的自动化发布动作）
    browserPublishFill: (accountId, payload) =>
      ipcRenderer.invoke('channel:browserPublishFill', accountId, payload),
    browserPublishSend: (accountId) => ipcRenderer.invoke('channel:browserPublishSend', accountId),
    publish: (id, payload) => ipcRenderer.invoke('channel:publish', id, payload),
    // 浏览器登录会话
    openLoginWindow: (id) => ipcRenderer.invoke('channel:openLoginWindow', id),
    closeLoginWindow: (id) => ipcRenderer.invoke('channel:closeLoginWindow', id),
    checkLoginStatus: (id) => ipcRenderer.invoke('channel:checkLoginStatus', id),
    listOpenLoginWindows: () => ipcRenderer.invoke('channel:listOpenLoginWindows'),
    // 发布记录（publish_records 真值表）
    publishRecordList: (itemId) => ipcRenderer.invoke('channel:publishRecordList', itemId),
    publishRecordClear: () => ipcRenderer.invoke('channel:publishRecordClear'),
    publishRecordStart: (input) => ipcRenderer.invoke('channel:publishRecordStart', input),
    publishRecordAdvance: (id, patch) => ipcRenderer.invoke('channel:publishRecordAdvance', id, patch),
    publishRecordRemoveByItem: (scheduleItemId) =>
      ipcRenderer.invoke('channel:publishRecordRemoveByItem', scheduleItemId),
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
  on: (channel, listener) => {
    const handler = (_: unknown, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
};

contextBridge.exposeInMainWorld('bridge', bridge);
