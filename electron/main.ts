import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, Notification } from 'electron';
import fsp from 'node:fs/promises';
import type {
  LLMRequest,
  OpenFileOptions,
  SaveFileOptions,
} from './shared/contract';
import { store } from './services/store';
import {
  secureGet,
  secureSet,
  secureRemove,
  secureRead,
} from './services/secure-store';
import { SECURE_KEY } from './shared/secure-keys';
import { chat } from './services/llm';
import { ocrIsAvailable, ocrRecognize } from './services/ocr';
import {
  scheduleList,
  scheduleGet,
  scheduleAdd,
  scheduleUpdate,
  scheduleRemove,
  scheduleClear,
  planList,
  planUpdate,
  opsPlanGet,
  opsPlanSave,
  ticketLogList,
  ticketLogAdd,
  ticketLogClear,
  getDbPath,
  leadList,
  leadGet,
  leadUpsert,
  leadBatchInsert,
  leadUpdate,
  leadRemove,
  leadClear,
  leadCount,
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
  contractRemove,
  contractClear,
  contractCount,
} from './services/sqlite';
import * as channelService from './services/publish';
import { openInAppBrowser, setBrowserParent } from './services/inapp-browser';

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

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  const win = new BrowserWindow({
    title: '智客 DTC',
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#F8FAFC',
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

  win.once('ready-to-show', () => win.show());

  if (isDev) {
    void win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: 'detach' });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain) console.error('[electron] 加载失败:', code, desc, url);
    });
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  // 外链统一交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow = win;
  // 内置浏览器窗口以主窗为父窗口
  setBrowserParent(() => mainWindow);
  return win;
}

app.whenReady().then(() => {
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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void store.flush();
  // 清理所有 BrowserView 登录窗口（session 仍保留在磁盘）
  channelService.listOpenLoginWindows().forEach((w: { accountId: string }) => {
    try { channelService.closeLoginWindow(w.accountId); } catch {}
  });
});

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

const controllers = new Map<string, AbortController>();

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

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (url.startsWith('http')) await shell.openExternal(url);
  });
  ipcMain.handle('shell:showItemInFolder', (_e, p: string) => shell.showItemInFolder(p));

  ipcMain.handle('llm:chat', async (_e, request: LLMRequest) => {
    const signalId = request.signalId ?? `req_${Date.now()}`;
    const controller = new AbortController();
    controllers.set(signalId, controller);
    try {
      // API Key 只存在主进程加密区；request.apiKey 为遗留字段，一律忽略
      const apiKey = await secureRead(SECURE_KEY.aiApiKey);
      return await chat({ ...request, apiKey }, controller.signal);
    } finally {
      controllers.delete(signalId);
    }
  });

  ipcMain.handle('llm:abort', (_e, signalId: string) => {
    controllers.get(signalId)?.abort();
    controllers.delete(signalId);
  });

  ipcMain.handle('ocr:isAvailable', () => ocrIsAvailable());
  ipcMain.handle('ocr:recognize', (_e, base64: string) => ocrRecognize(base64));

  /* ---------- Ops 线上运营 ---------- */

  ipcMain.handle('ops:scheduleList', (_e, query) => scheduleList(query ?? {}));
  ipcMain.handle('ops:scheduleGet', (_e, id: string) => scheduleGet(id));
  ipcMain.handle('ops:scheduleAdd', (_e, item) => {
    const id = scheduleAdd(item as Parameters<typeof scheduleAdd>[0]);
    return { id };
  });
  ipcMain.handle('ops:scheduleUpdate', (_e, id: string, patch) => {
    scheduleUpdate(id, patch);
  });
  ipcMain.handle('ops:scheduleRemove', (_e, id: string) => scheduleRemove(id));
  ipcMain.handle('ops:scheduleClear', () => scheduleClear());

  ipcMain.handle('ops:planList', () => planList());
  ipcMain.handle('ops:planUpdate', (_e, platform: string, patch) => {
    const row = planList().find((r) => r.platform === platform);
    const current = row ?? { weeklyTarget: 2, directions: [] as string[] };
    const weeklyTarget = (patch as Record<string, unknown>)?.weeklyTarget as number ?? current.weeklyTarget;
    const directions = (patch as Record<string, unknown>)?.directions as string[] ?? current.directions;
    planUpdate(platform, weeklyTarget, directions);
  });

  ipcMain.handle('ops:opsPlanGet', (_e, weekStart: string) => {
    const row = opsPlanGet(weekStart);
    if (!row) return null;
    return {
      weekStart: row.weekStart,
      theme: row.theme,
      themeDescription: row.themeDescription,
      platformPlans: JSON.parse(row.platformPlans),
      generatedAt: row.generatedAt,
      basedOnReview: !!row.basedOnReview,
    };
  });
  ipcMain.handle('ops:opsPlanSave', (_e, plan) => {
    opsPlanSave({
      weekStart: plan.weekStart,
      theme: plan.theme,
      themeDescription: plan.themeDescription ?? '',
      platformPlans: JSON.stringify(plan.platformPlans),
      generatedAt: plan.generatedAt,
      basedOnReview: plan.basedOnReview ? 1 : 0,
    });
  });

  ipcMain.handle('ops:ticketLogList', (_e, limit?: number) => ticketLogList(limit));
  ipcMain.handle('ops:ticketLogAdd', (_e, title: string, platform: string) => {
    const at = new Date().toISOString();
    const id = `tkt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    ticketLogAdd(id, title, platform, at);
  });
  ipcMain.handle('ops:ticketLogClear', () => ticketLogClear());

  ipcMain.handle('ops:dbPath', () => getDbPath());

  /* ---------- Leads 线索 ---------- */

  ipcMain.handle('lead:list', (_e, query) => leadList(query ?? {}));
  ipcMain.handle('lead:get', (_e, id: string) => leadGet(id));
  ipcMain.handle('lead:upsert', (_e, item) => ({
    id: leadUpsert(item as Parameters<typeof leadUpsert>[0]),
  }));
  ipcMain.handle('lead:batchInsert', (_e, items) =>
    leadBatchInsert(items as Parameters<typeof leadBatchInsert>[0])
  );
  ipcMain.handle('lead:update', (_e, id: string, patch) => leadUpdate(id, patch));
  ipcMain.handle('lead:remove', (_e, id: string) => leadRemove(id));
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
  ipcMain.handle('contract:remove', (_e, id: string) => contractRemove(id));
  ipcMain.handle('contract:clear', () => contractClear());
  ipcMain.handle('contract:count', () => contractCount());

  /* ---------- Browser 内置浏览器 ---------- */

  ipcMain.handle('browser:open', (_e, url: string, title?: string) => {
    openInAppBrowser(url, title);
  });

  /* ---------- Channel 渠道集成 ---------- */

  /** 日志脱敏：平台错误里可能带 URL 与 query，避免 secret / token 落进主进程日志 */
  const redact = (text: string): string =>
    text.replace(/([^&=?\s]*(?:secret|token|key|password|pwd)[^&=?\s]*=)([^&\s]+)/gi, '$1***');

  /**
   * 结果型通道（契约返回体本身带 ok / message）：异常兜底为 { ok:false, message }。
   */
  const safe = (fn: (...args: any[]) => any) => async (...args: any[]) => {
    try { return await fn(...args); }
    catch (e) {
      console.error('[IPC channel]', redact(String((e as any)?.message ?? e)));
      return { ok: false, message: ((e as any)?.message ?? String(e)) };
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
      console.error('[IPC channel]', redact(String((e as any)?.message ?? e)));
      throw e;
    }
  };

  ipcMain.handle('channel:describeAll', guard(() => channelService.describeAll()));
  ipcMain.handle('channel:accountList', guard(() => channelService.listAccounts()));
  ipcMain.handle('channel:accountSave', guard((_e: any, input: any) => channelService.saveAccount(input)));
  ipcMain.handle('channel:accountRemove', guard((_e: any, id: string) => channelService.removeAccount(id)));
  ipcMain.handle('channel:testConnection', safe((_e: any, id: string) => channelService.testConnection(id)));
  ipcMain.handle('channel:testLogin', safe((_e: any, id: string) => channelService.testLogin(id)));
  ipcMain.handle('channel:publish', safe((_e: any, id: string, payload: any) => channelService.publish(id, payload)));
  ipcMain.handle('channel:openLoginWindow', safe((_e: any, id: string) => channelService.openLoginWindow(id)));
  ipcMain.handle('channel:closeLoginWindow', safe((_e: any, id: string) => channelService.closeLoginWindow(id)));
  ipcMain.handle('channel:checkLoginStatus', guard((_e: any, id: string) => channelService.checkLoginStatus(id)));
  ipcMain.handle('channel:listOpenLoginWindows', guard(() => channelService.listOpenLoginWindows()));
}
