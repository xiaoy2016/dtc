import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import fsp from 'node:fs/promises';
import type {
  LLMRequest,
  OpenFileOptions,
  SaveFileOptions,
} from './shared/contract';
import { store } from './services/store';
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
} from './services/sqlite';
import * as channelService from './services/publish';
import { openInAppBrowser, setBrowserParent } from './services/inapp-browser';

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
});

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

const controllers = new Map<string, AbortController>();

function registerIpc() {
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
      return await chat(request, controller.signal);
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

  /* ---------- Browser 内置浏览器 ---------- */

  ipcMain.handle('browser:open', (_e, url: string, title?: string) => {
    openInAppBrowser(url, title);
  });

  /* ---------- Channel 渠道集成 ---------- */

  ipcMain.handle('channel:describeAll', () => channelService.describeAll());
  ipcMain.handle('channel:accountList', () => channelService.listAccounts());
  ipcMain.handle('channel:accountSave', (_e, input) => channelService.saveAccount(input));
  ipcMain.handle('channel:accountRemove', (_e, id: string) => channelService.removeAccount(id));
  ipcMain.handle('channel:testConnection', (_e, id: string) => channelService.testConnection(id));
  ipcMain.handle('channel:publish', (_e, id: string, payload) =>
    channelService.publish(id, payload)
  );
}
