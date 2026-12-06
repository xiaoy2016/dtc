import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  Notification,
} from 'electron';
import fsp from 'node:fs/promises';
import type {
  OpenFileOptions,
  SaveFileOptions,
  CommentLeadStage,
  CommentLeadQuality,
} from './shared/contract';
import { store } from './services/store';
import {
  secureGet,
  secureSet,
  secureRemove,
} from './services/secure-store';
import {
  getDb,
  leadList,
  leadGet,
  leadUpsert,
  leadBatchInsert,
  leadUpdate,
  leadReviewQuality,
  leadRemove,
  leadDupeList,
  leadDupeResolve,
  mergeLeadPair,
  undoMerge,
  leadDedupGate,
  candidateFromLeadInsert,
  leadClear,
  leadCount,
  leadConvertToContract,
  ticketList,
  ticketGet,
  ticketInsert,
  ticketUpdate,
  ticketRemove,
  ticketClear,
  ticketCount,
  ticketAdvance,
  contractList,
  contractGet,
  contractInsert,
  contractUpdate,
  contractAdvance,
  contractRemove,
  contractClear,
  contractCount,
  commentLeadList,
  commentLeadGet,
  commentLeadUpsertBatch,
  commentLeadAdvance,
  commentLeadSetQuality,
  commentLeadLinkLead,
  commentLeadImportAtomic,
  commentLeadRemove,
  commentLeadStats,
  maybeRunScheduledBackups,
} from './services/sqlite';
import { generateCoverImage } from './services/cover-image';
import { registerRpaIpc } from './services/comment-rpa';
import { startClientMcp, stopClientMcp } from './services/mcp-http/bootstrap';
import { startBridge, stopBridge } from './services/bridge/browser-bridge';
import { lifecyclePreview, purgeExpired, type LifecyclePreview } from './services/db/lifecycle';
import { auditQuery } from './services/db/audit';
import { listBackups } from './services/db/backup';
import { restoreBackupFile } from './services/db/restore';

// ── 证书容错：仅放行已知平台域名，不全局放行 ──
const CERT_ALLOW_DOMAINS = [
  'mp.weixin.qq.com',
  'channels.weixin.qq.com',
  'creator.douyin.com',
  'creator.kuaishou.com',
  'cp.kuaishou.com',
  'creator.xiaohongshu.com',
];
app.on('certificate-error', (_e: any, _webContents: any, url: string, _error: any, _certificate: any, callback: any) => {
  try {
    const host = new URL(url).hostname;
    if (CERT_ALLOW_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
      callback(true);
      return;
    }
  } catch { /* invalid url, fall through */ }
  callback(false);
});

const isDev = process.env.NODE_ENV === 'development';
const DEV_URL = 'http://127.0.0.1:5199';

// 应用图标母版：开发态用于窗口/Dock；打包态该文件不在包内，由 electron-builder 注入 app icon
const APP_ICON = path.join(app.getAppPath(), 'client/build/resources/icon.png');

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  // 应用图标：打包态由 electron-builder 注入 app icon；开发态/Win/Linux 显式指定窗口图标
  const win = new BrowserWindow({
    title: '智客 DTC',
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#F7F9FC', // 品牌云白
    ...(existsSync(APP_ICON) ? { icon: APP_ICON } : {}),
    show: false,
    titleBarStyle: 'hiddenInset',
    titleBarOverlay: false,
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  // 默认最大化启动（保证宽视口；平台弹层在窄窗会切移动式排版）
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });

  if (isDev) {
    void win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: 'detach' });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain) console.error('[electron] 加载失败:', code, desc, url);
    });
  } else {
    void win.loadFile(path.join(__dirname, '../../frontend-dist/index.html'));
  }

  // 外链统一交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow = win;
  return win;
}

/**
 * 生命周期到期提示（T-07-005，ADR-0016）：启动后若有到期数据 → 原生对话框列明细，
 * 用户确认「立即清理」才执行 purgeExpired；「暂不清理」跳过本轮，下次启动再提示。
 */
async function promptLifecyclePurge(win: BrowserWindow | null): Promise<void> {
  try {
    const preview: LifecyclePreview = lifecyclePreview();
    if (preview.totalRows === 0 && preview.totalFiles === 0) return;

    const c = preview.counts;
    const lines = [
      c.rawLogs ? `· 原始浏览日志 ${c.rawLogs} 条（>180 天）` : '',
      c.digests ? `· Digest 派生摘要 ${c.digests} 条（>90 天，可重算）` : '',
      c.sessions ? `· 浏览会话 ${c.sessions} 条 + 检查点 ${c.checkpoints} 条（>30 天）` : '',
      c.evidenceRows ? `· 评论证据记录 ${c.evidenceRows} 条（>180 天）` : '',
      c.evidenceFiles ? `· 证据/截图文件 ${c.evidenceFiles} 个（>180 天）` : '',
      c.audit ? `· 审计日志 ${c.audit} 条（>180 天）` : '',
    ].filter(Boolean);

    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      title: '数据生命周期清理',
      message: `有 ${preview.totalRows} 条记录与 ${preview.totalFiles} 个文件已过保留期，是否立即清理？`,
      detail:
        (lines.length ? `${lines.join('\n')}\n\n` : '') +
        '清理后 Digest 等派生数据可在原始数据保留期内重新生成；线索及业务证据引用不受影响。',
      buttons: ['立即清理', '暂不清理'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      const result = purgeExpired();
      try { win?.webContents.send('lifecycle:purged', result); } catch { /* 主窗销毁中 */ }
    }
  } catch {
    /* 提示/清理失败不阻塞启动，下轮再提示 */
  }
}

app.whenReady().then(() => {
  // 开发态让 macOS Dock 显示品牌图标（打包态由 electron-builder 注入，无需设置）
  if (process.platform === 'darwin' && app.dock && existsSync(APP_ICON)) {
    app.dock.setIcon(APP_ICON);
  }

  // 迁移 fail-closed（T-07-004，ADR-0015）：结构迁移失败 → 弹窗报错 + 退出，
  // 禁止半迁移状态继续写库；备份文件位于 userData/backups/（pre-migrate 档可恢复）
  try {
    getDb();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      dialog.showMessageBoxSync({
        type: 'error',
        title: '数据库迁移失败',
        message: '本地数据库结构升级失败，应用无法安全启动。',
        detail: `${msg}\n\n恢复方法：用 userData/backups/ 下最新的 pre-migrate 备份通过「恢复备份」入口还原，或联系支持。`,
        buttons: ['退出'],
      });
    } catch { /* 无头环境下忽略弹窗 */
    }
    app.exit(1);
    return;
  }

  // 代理容错：系统代理配置了但代理软件未运行 → 浏览相关会话降级直连（防 ERR_PROXY_CONNECTION_FAILED 白屏）
  void (async () => {
    const { applyProxyFallback } = await import('./services/proxy-fallback');
    const r = await applyProxyFallback(session.defaultSession);
    if (r === 'direct') console.log('[proxy] 系统代理不可达，已降级直连');
  })();

  // macOS 保留原生最小化/最大化快捷键，去掉冗余菜单项
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ])
  );

  registerIpc();
  createWindow();

  // 数据生命周期清理提示（T-07-005，ADR-0016）——必须在 createWindow 之后调用：
  // 此前放在 registerIpc 尾部（先于 createWindow 执行），mainWindow 尚为 null，
  // dialog.showMessageBox(null) 抛错被 try/catch 吞掉 → 启动提示从未显示过（A-8-1）
  void promptLifecyclePurge(mainWindow);

  /* V11-T2：客户端启动 = MCP 启动（内嵌 MCP HTTP，WorkBuddy 经 bridge.mjs 接入指挥）。
     失败不阻塞客户端本地使用（桥接器侧会给出可读错误）。 */
  startClientMcp()
    .then((port) => console.log(`[mcp-http] 内嵌 MCP 已启动：http://127.0.0.1:${port}`))
    .catch((err) => console.error('[mcp-http] 启动失败：', err));

  // B1 浏览器桥（唯一采集通道 = 用户本地 Chrome + MV3 扩展）：启动失败不阻塞客户端本地使用
  startBridge()
    .then((port) => console.log(`[bridge] 浏览器桥已启动：ws://127.0.0.1:${port}/ws`))
    .catch((err) => console.error('[bridge] 启动失败：', err));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void store.flush();
  // 停止内嵌 MCP HTTP 服务（清理端口文件）
  stopClientMcp();
  // 停止浏览器桥（断开扩展连接 + 拒绝在途命令）
  stopBridge();
});

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  /* 系统级消息通知（工单提醒等） */
  ipcMain.handle('notify:push', (_e, options: { title: string; body: string }) => {
    if (!Notification.isSupported()) return false;
    new Notification({ title: options?.title ?? '智客 DTC', body: options?.body ?? '' }).show();
    return true;
  });

  ipcMain.handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }));

  ipcMain.handle('store:get', (_e, key: string) => store.get(key));
  ipcMain.handle('store:set', (_e, key: string, value: unknown) =>
    store.set(key, value)
  );
  ipcMain.handle('store:remove', (_e, key: string) => store.remove(key));
  ipcMain.handle('store:keys', () => store.keys());
  ipcMain.handle('store:clear', () => store.clear());

  /* ---------- 敏感配置（safeStorage 加密，明文不回传渲染层） ---------- */

  ipcMain.handle('secure:get', (_e, key: string) => secureGet(key));
  ipcMain.handle('secure:set', (_e, key: string, value: string) => secureSet(key, value ?? ''));
  ipcMain.handle('secure:remove', (_e, key: string) => secureRemove(key));

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);

  ipcMain.handle('dialog:openFile', async (_e, options: OpenFileOptions = {}) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      title: options.title,
      filters: options.filters,
      properties: options.properties ?? ['openFile'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dialog:saveFile', async (_e, options: SaveFileOptions = {}) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!win) return null;
    const res = await dialog.showSaveDialog(win, {
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters,
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('fs:readText', async (_e, p: string) => fsp.readFile(p, 'utf-8'));
  ipcMain.handle('fs:writeText', async (_e, p: string, content: string) =>
    fsp.writeFile(p, content, 'utf-8')
  );
  // 保存裁剪后的封面图到 userData/cover 目录，返回本地路径
  ipcMain.handle('fs:saveCoverImage', async (_e, base64: string) => {
    const dir = path.join(app.getPath('userData'), 'cover');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `cover-${Date.now()}.jpg`);
    await fsp.writeFile(file, Buffer.from(base64, 'base64'));
    return file;
  });
  // 读取本地图片转 base64（渲染进程加载本地图片用，绕过 file:// 安全限制）
  ipcMain.handle('fs:readImageBase64', async (_e, imagePath: string) => {
    const buf = await fsp.readFile(imagePath);
    return buf.toString('base64');
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (url.startsWith('http')) await shell.openExternal(url);
  });
  ipcMain.handle('shell:showItemInFolder', (_e, p: string) => shell.showItemInFolder(p));

  /* ---------- Leads 线索 ---------- */

  ipcMain.handle('lead:list', (_e, query) => leadList(query ?? {}));
  ipcMain.handle('lead:get', (_e, id: string) => leadGet(id));
  ipcMain.handle('lead:upsert', (_e, item) => {
    const row = item as Parameters<typeof leadUpsert>[0];
    // 已存在的 id = 更新路径，不走去重网关；新建先过 FR-E9 网关
    if (leadGet(row.id)) return { id: leadUpsert(row) };
    const gate = leadDedupGate({ row, candidate: candidateFromLeadInsert(row) });
    if (gate.action === 'insert') return { id: gate.leadId! };
    if (gate.action === 'queued') {
      return { id: '', queued: true, dupeId: gate.dupeId, masterId: gate.masterId, match: gate.match };
    }
    return { id: gate.masterId!, autoMerged: true, masterId: gate.masterId, dupeId: gate.dupeId, match: gate.match };
  });
  ipcMain.handle('lead:batchInsert', (_e, items) =>
    leadBatchInsert(items as Parameters<typeof leadBatchInsert>[0])
  );
  ipcMain.handle('lead:dupeList', (_e, query) => leadDupeList(query ?? {}));
  ipcMain.handle('lead:dupeResolve', (_e, id: string, action: 'merge' | 'dismiss') => leadDupeResolve(id, action));
  ipcMain.handle('lead:merge', (_e, masterId: string, slaveId: string, opts) =>
    mergeLeadPair(masterId, slaveId, opts ?? {})
  );
  ipcMain.handle('lead:undoMerge', (_e, mergeId: string) => undoMerge(mergeId));
  ipcMain.handle('lead:update', (_e, id: string, patch) => leadUpdate(id, patch));
  ipcMain.handle('lead:reviewQuality', (_e, id: string, review) => leadReviewQuality(id, review));
  ipcMain.handle('lead:remove', (_e, id: string) => leadRemove(id));
  ipcMain.handle('lead:convertToContract',
    (_e, leadId: string, opts?: { amount?: number; items?: string[] }) =>
      leadConvertToContract({ leadId, ...opts }));
  ipcMain.handle('lead:clear', () => leadClear());
  ipcMain.handle('lead:count', () => leadCount());

  /* ---------- Tickets 工单 ---------- */

  ipcMain.handle('ticket:list', (_e, query) => ticketList(query ?? {}));
  ipcMain.handle('ticket:get', (_e, id: string) => ticketGet(id));
  ipcMain.handle('ticket:insert', (_e, item) => ({
    id: ticketInsert(item as Parameters<typeof ticketInsert>[0]),
  }));
  ipcMain.handle('ticket:update', (_e, id: string, patch) =>
    ticketUpdate(id, patch as Parameters<typeof ticketUpdate>[1])
  );
  ipcMain.handle('ticket:remove', (_e, id: string) => ticketRemove(id));
  ipcMain.handle(
    'ticket:advance',
    (_e, id: string, newStatus: Parameters<typeof ticketAdvance>[1], operator?: string, notes?: string, extraPatch?: Parameters<typeof ticketAdvance>[4]) =>
      ticketAdvance(id, newStatus, operator, notes, extraPatch)
  );
  ipcMain.handle('ticket:clear', () => ticketClear());
  ipcMain.handle('ticket:count', () => ticketCount());

  /* ---------- Contracts 合同 ---------- */

  ipcMain.handle('contract:list', (_e, query) => contractList(query ?? {}));
  ipcMain.handle('contract:get', (_e, id: string) => contractGet(id));
  ipcMain.handle('contract:insert', (_e, item) => ({
    id: contractInsert(item as Parameters<typeof contractInsert>[0]),
  }));
  ipcMain.handle('contract:update', (_e, id: string, patch) =>
    contractUpdate(id, patch as Parameters<typeof contractUpdate>[1])
  );
  ipcMain.handle('contract:advance',
    (_e, id: string, toStatus?: Parameters<typeof contractAdvance>[1], operator?: string) =>
      contractAdvance(id, toStatus, operator)
  );
  ipcMain.handle('contract:remove', (_e, id: string) => contractRemove(id));
  ipcMain.handle('contract:clear', () => contractClear());
  ipcMain.handle('contract:count', () => contractCount());

  /* ---------- 评论采集 RPA（只读 · 固定路径 · 零大模型 · 浏览器随客户端） ---------- */

  registerRpaIpc();

  /* ---------- IPC 错误处理助手（数据型/结果型通道统一收口） ---------- */

  /** 日志脱敏：平台错误里可能带 URL 与 query，避免 secret / token 落进主进程日志 */
  const redact = (text: string): string =>
    text.replace(/([^&=?\s]*(?:secret|token|key|password|pwd)[^&=?\s]*=)([^&\s]+)/gi, '$1***');

  /** 统一错误文本提取：unknown 收窄，不用 as any */
  const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

  /**
   * 结果型通道（契约返回体本身带 ok / message）：异常兜底为 { ok:false, message }。
   */
  const safe = (fn: (...args: any[]) => any) => async (...args: any[]) => {
    try { return await fn(...args); }
    catch (e) {
      console.error('[IPC channel]', redact(errMsg(e)));
      return { ok: false, message: errMsg(e) };
    }
  };

  /**
   * 数据型通道（契约返回数组 / 实体，没有 ok 字段）：异常必须抛出由渲染层 catch。
   * 若在此兜底成 { ok:false }，渲染层会把错误对象当实体塞进 store，
   * 后续 accounts.filter(...) 会直接崩溃（契约被破坏）。
   */
  const guard = (fn: (...args: any[]) => any) => async (...args: any[]) => {
    try { return await fn(...args); }
    catch (e) {
      console.error('[IPC channel]', redact(errMsg(e)));
      throw e;
    }
  };

  // 数据生命周期（T-07-005，ADR-0016）：到期清理前提示 → 用户确认后执行
  // （取代旧「启动静默清理 30 天浏览日志」，保留期按决议：原始 180/派生 90/会话 30/审计 180）
  ipcMain.handle('app:lifecyclePreview', guard(() => lifecyclePreview()));
  ipcMain.handle('app:lifecyclePurge', guard(() => purgeExpired()));
  ipcMain.handle('app:auditQuery', guard((_e, q) => auditQuery(q ?? {})));
  ipcMain.handle('app:backupList', guard(() => listBackups()));
  ipcMain.handle('app:restoreBackup', guard(async (_e: any, backupFile: string) => {
    // 影响确认卡（ADR-0019 §3.3）：恢复动作不可逆性高，原生 dialog 二次确认
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      buttons: ['取消', '确认恢复'],
      defaultId: 0,
      cancelId: 0,
      title: '确认从备份恢复',
      message: `将从备份档恢复数据库：${backupFile.split(/[\\/]/).pop()}`,
      detail:
        '当前数据库将改名 .broken 留证（可用于回退）；\n' +
        '恢复以该备份档生成时刻为准，其后的新增数据不会找回；\n' +
        '恢复前请确保巡航与采集任务已停止。',
    });
    if (choice !== 1) return { cancelled: true };
    const result = await restoreBackupFile(backupFile);
    return { cancelled: false, ...result };
  }));

  // 备份调度（T-07-003，ADR-0019）：启动时检查每日/每周档位是否到期，失败不阻塞启动
  maybeRunScheduledBackups().catch(() => undefined);
  setInterval(() => {
    maybeRunScheduledBackups().catch(() => undefined);
  }, 24 * 3600 * 1000).unref?.();

  /* ---------- 封面图（OP-30 文章投放配图：文生图 → 落盘 → 随投放载荷进编辑器） ---------- */
  ipcMain.handle('cover:generate', safe((_e: any, title: string, platformLabel: string) => generateCoverImage(title, platformLabel)));

  /* ---------- 评论线索（获客专题 v0.4，全部数据型走 guard） ---------- */
  ipcMain.handle('commentLead:list', guard((_e: any, query?: any) => commentLeadList(query ?? {})));
  ipcMain.handle('commentLead:get', guard((_e: any, id: string) => commentLeadGet(id)));
  ipcMain.handle('commentLead:upsert', guard((_e: any, items: any) => commentLeadUpsertBatch(items)));
  ipcMain.handle('commentLead:advance', guard((_e: any, id: string, toStage: string, logEntry?: any) =>
    commentLeadAdvance(id, toStage as CommentLeadStage, logEntry)
  ));
  // T-AC-007 mark_lead：人工质检标记（quality 更新 + mark 轨迹留痕，duplicate 不可人工设置）
  ipcMain.handle('commentLead:setQuality', guard((_e: any, id: string, quality: string, logEntry?: any) =>
    commentLeadSetQuality(id, quality as Exclude<CommentLeadQuality, 'duplicate'>, logEntry)
  ));
  ipcMain.handle('commentLead:linkLead', guard((_e: any, id: string, leadId: string) =>
    commentLeadLinkLead(id, leadId)
  ));
  ipcMain.handle('commentLead:importAsLead', guard(
    (_e: any, commentLeadId: string, lead: any, logEntry: any) =>
      commentLeadImportAtomic(commentLeadId, lead, logEntry)
  ));
  ipcMain.handle('commentLead:remove', guard((_e: any, id: string) => commentLeadRemove(id)));
  ipcMain.handle('commentLead:stats', guard(() => commentLeadStats()));


}
