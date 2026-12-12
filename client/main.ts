/**
 * 智客 DTC —— Electron 主进程入口（纯编排：启动序列 + 退出流程）。
 *
 * 功能已拆分（docs/v3/client/main.ts-审查记录.md，功能拆解批次）：
 *   client/bootstrap/cert-allowlist.ts    证书容错白名单
 *   client/bootstrap/window.ts            主窗创建（preload/前端产物路径在此维护）
 *   client/bootstrap/lifecycle.ts         单实例锁 + 休眠/唤醒钩子
 *   client/bootstrap/lifecycle-prompt.ts  启动清理提示（T-07-005/ADR-0016）
 *   client/core/exception.ts              全局异常兜底（uncaught/rejection）
 *   client/core/security.ts               安全基线（CSP 头 + web 权限拦截 + 导航护栏）
 *   client/ipc/                           IPC 8 层（channel/validator/handler，见 ipc/registry.ts）
 *   client/services/sqlite/               SQLite 数据层（统一转出口 sqlite/index.ts）
 *
 * 安全边界：contextIsolation + sandbox 开启，渲染层仅经 preload 桥调用；
 * CSP 见 shared/csp.ts（单一来源）。启动顺序有严格依赖（whenReady 内注释）：
 *   getDb → initLogger → registerSecurityBaseline → registerAllIpc → createWindow
 *   → promptLifecyclePurge → 备份调度/旁路服务
 */
import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  session,
} from 'electron';
import { store } from './services/config/store';
import { getDb, maybeRunScheduledBackups } from './services/sqlite';
import { startClientMcp, stopClientMcp, schedulerRunNow } from './mcp/server/runtime';
import { startBridge, stopBridge } from './services/bridge/browser-bridge';
import { initLogger } from './services/log/logger';
import { registerAllIpc } from './ipc/registry';
import { registerGlobalErrorHandlers } from './core/exception';
import { acquireSingleInstanceLock, onSecondInstance, registerPowerMonitorHooks } from './bootstrap/lifecycle';
import { registerSecurityBaseline } from './core/security';
import { registerCertErrorHandling } from './bootstrap/cert-allowlist';
import { createWindow } from './bootstrap/window';
import { promptLifecyclePurge } from './bootstrap/lifecycle-prompt';

// ── 全局异常兜底（core/exception.ts）：任何业务模块加载前注册 ──
registerGlobalErrorHandlers();

// ── 单实例锁（bootstrap/lifecycle.ts）：第二实例直接退出，防 SQLite 双写与端口抢占 ──
if (!acquireSingleInstanceLock()) {
  app.quit();
} else {
  onSecondInstance(() => mainWindow);
}

// ── 证书容错（bootstrap/cert-allowlist.ts）：仅放行已知采集平台域名 ──
registerCertErrorHandling();

// 开发态 Dock 图标用的母版（打包态由 electron-builder 注入，无需设置）
const APP_ICON = path.join(app.getAppPath(), 'client/build/resources/icon.png');

let mainWindow: BrowserWindow | null = null;

/** 建主窗并登记引用；closed 时置空（A-1：防 IPC 命中已销毁实例） */
function openMainWindow(): void {
  mainWindow = createWindow(() => { mainWindow = null; });
}

/** 备份调度（T-07-003，ADR-0019）：启动/唤醒时检查每日/每周档位是否到期，失败不阻塞启动。
 *  B-4（审查记录）：副作用放在启动序列而非 IPC 注册内，避免重复注册叠加定时器。 */
function startBackupScheduler(): void {
  maybeRunScheduledBackups().catch(() => undefined);
  setInterval(() => {
    maybeRunScheduledBackups().catch(() => undefined);
  }, 24 * 3600 * 1000).unref?.();
}

/** 旁路服务（V11-T2 / B1）：失败不阻塞客户端本地使用（桥接器侧给可读错误） */
function startSidecarServices(): void {
  // 内嵌 MCP HTTP，WorkBuddy 经 bridge.mjs 接入指挥
  startClientMcp()
    .then((port) => console.log(`[mcp-http] 内嵌 MCP 已启动：http://127.0.0.1:${port}`))
    .catch((err) => console.error('[mcp-http] 启动失败：', err));
  // 浏览器桥（唯一采集通道 = 用户本地 Chrome + MV3 扩展）
  startBridge()
    .then((port) => console.log(`[bridge] 浏览器桥已启动：ws://127.0.0.1:${port}/ws`))
    .catch((err) => console.error('[bridge] 启动失败：', err));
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

  // v2 全局运行日志：Electron 启动时用应用日志目录初始化单例（后续所有模块/前端共用）。
  // dev-only：打包环境 app.isPackaged=true 时 logger 内部强制 no-op，一行不写。
  initLogger({ dir: path.join(app.getPath('userData'), 'logs'), role: 'main' });

  // 安全基线（core/security.ts）：CSP 头 + web 权限拦截 + 导航护栏，建窗前注册
  registerSecurityBaseline();

  // 代理容错：系统代理配置了但代理软件未运行 → 浏览相关会话降级直连（防 ERR_PROXY_CONNECTION_FAILED 白屏）
  void (async () => {
    const { applyProxyFallback } = await import('./services/network/proxy-fallback');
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

  // IPC 装配：全部通道注册在 client/ipc/（channel/validator/handler 8 层，见 ipc/registry.ts）；
  // 传 getter 而非引用，保证 A-1 置空后系统域拿到的是最新窗口状态。
  registerAllIpc(() => mainWindow, schedulerRunNow);
  openMainWindow();

  // 数据生命周期清理提示（T-07-005，ADR-0016）——必须在 createWindow 之后调用（A-8-1，
  // 详见 bootstrap/lifecycle-prompt.ts 头注释）
  void promptLifecyclePurge(mainWindow);

  startBackupScheduler();
  startSidecarServices();
  registerPowerMonitorHooks(() => startBackupScheduler());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// A-2（审查记录）：退出前必须等 store 落盘完成 —— store.ts 写入是 200ms 防抖 +
// 异步 writeFile+rename，直接 void flush() 进程可能先于写盘退出，丢失最后 200ms
// 的配置变更。拦截一次退出，flush + 停服后再次 quit；quitting 标记防递归。
let quitting = false;
app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void (async () => {
    try {
      await store.flush();
    } catch (err) {
      console.error('[store] 退出前落盘失败:', err);
    }
    // 停止内嵌 MCP HTTP 服务（清理端口文件）
    stopClientMcp();
    // 停止浏览器桥（断开扩展连接 + 拒绝在途命令）
    stopBridge();
    app.quit();
  })();
});
