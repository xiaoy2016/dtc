/**
 * 启动装配 · 主窗创建（main.ts 拆分）。
 *
 * main.ts 持有 mainWindow 引用并传 getter 给 IPC 层；本文件只负责「建一个窗」，
 * 窗口销毁（closed）通过 onClosed 回调通知 main.ts 置空引用
 * （A-1 审查修复：macOS 关窗驻留期间防止 IPC 命中已销毁实例）。
 */
import path from 'node:path';
import { existsSync } from 'node:fs';
import { app, BrowserWindow, shell } from 'electron';
import { logEvent } from '../services/log/logger';

const isDev = process.env.NODE_ENV === 'development';
const DEV_URL = 'http://127.0.0.1:5199';

// 应用图标母版：开发态用于窗口/Dock；打包态该文件不在包内，由 electron-builder 注入 app icon
const APP_ICON = path.join(app.getAppPath(), 'client/build/resources/icon.png');

export function createWindow(onClosed: () => void): BrowserWindow {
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
      // 编译产物保留目录层级：本文件位于 dist-electron/client/bootstrap/，
      // preload.js 在上一级 dist-electron/client/（main.js 同级，见 package.json main 字段）
      preload: path.join(__dirname, '../preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 2026-12-11 安全加固：preload 为纯 CJS 产物（无 Node 内置依赖，仅 electron +
      // 相对常量模块），满足 sandbox 约束。若真机出现白屏，回退 false 并排查 preload 依赖。
      sandbox: true,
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
    // DevTools 改为按需打开（Ctrl/Cmd+Shift+I）：detach 窗口会抢占焦点盖住应用，
    // 且在未选中元素时主体呈空白，容易被误认为"白屏"。
    if (process.env.ZHIKE_OPEN_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain) console.error('[electron] 加载失败:', code, desc, url);
    });
  } else {
    // 生产态加载前端产物：__dirname=dist-electron/client/bootstrap/，frontend-dist 与 dist-electron 同在 output/ 下
    void win.loadFile(path.join(__dirname, '../../../frontend-dist/index.html'));
  }

  // 外链统一交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // A-1（审查记录）：窗口销毁后通知 main.ts 置空引用（可选链不防已销毁对象）
  win.on('closed', onClosed);

  // 渲染进程崩溃恢复（模块 4 异常处理）：gone ≠ closed（进程死但窗口还在，白屏挂着）。
  // 非 clean-exit 时自动重载一次；连续崩溃靠 reloadCount 防循环（>3 次交还用户手动处理），
  // 成功加载后清零，避免偶发崩溃累计耗尽恢复次数。
  let reloadCount = 0;
  win.webContents.on('did-finish-load', () => { reloadCount = 0; });
  win.webContents.on('render-process-gone', (_e, details) => {
    const { reason, exitCode } = details;
    console.error('[electron] 渲染进程崩溃:', reason, exitCode);
    try {
      logEvent('ERROR', 'PROCESS', 'render-process-gone', { reason, exitCode });
    } catch { /* 日志未初始化时忽略 */ }
    if (reason !== 'clean-exit' && reloadCount < 3) {
      reloadCount += 1;
      setTimeout(() => { if (!win.isDestroyed()) void win.reload(); }, 300);
    }
  });

  return win;
}
