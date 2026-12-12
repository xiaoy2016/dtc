/**
 * 应用生命周期（12 模块架构 · 模块 1）：单实例锁 + 系统电源事件。
 *
 * 第二实例直接退出，避免双开导致：SQLite 双写竞争（WAL 下 busy 风暴）、
 * 内嵌 MCP/浏览器桥端口被占、备份调度重复触发。
 * 首实例收到 second-instance 时聚焦/还原主窗（用户双开图标的真实意图是「把应用叫出来」）。
 * 休眠/唤醒：suspend/resume 留痕；唤醒时补跑备份调度（睡眠跨过档位到期点时补执行）。
 */
import { app, BrowserWindow, powerMonitor } from 'electron';
import { logEvent } from '../services/log/logger';

type GetMainWindow = () => BrowserWindow | null;

/** 请求单实例锁；返回 false 表示已有实例在跑（调用方应立即退出进程） */
export function acquireSingleInstanceLock(): boolean {
  return app.requestSingleInstanceLock();
}

/** 注册第二实例唤起处理：聚焦主窗；窗已销毁时由 main.ts 的 activate 逻辑兜底重建 */
export function onSecondInstance(getMainWindow: GetMainWindow): void {
  app.on('second-instance', () => {
    const win = getMainWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

/** 休眠/唤醒钩子：唤醒补跑备份调度（onResume 为主进程注入的副作用回调，失败不阻塞） */
export function registerPowerMonitorHooks(onResume: () => void): void {
  powerMonitor.on('suspend', () => {
    try { logEvent('INFO', 'LIFECYCLE', 'suspend', undefined); } catch { /* 日志未初始化 */ }
  });
  powerMonitor.on('resume', () => {
    try { logEvent('INFO', 'LIFECYCLE', 'resume', undefined); } catch { /* 忽略 */ }
    try { onResume(); } catch { /* 补跑失败不阻塞唤醒流程 */ }
  });
}
