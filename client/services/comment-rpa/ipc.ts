/**
 * 评论采集 RPA —— IPC 注册（main.ts 在 registerIpc 阶段调用一次）
 *
 * 独立成文件（与 browser-control/index.ts 同款纪律）：main.ts 只加 import + 一行调用，
 * RPA 域的通道细节不污染主进程入口。契约返回裸值（非 {ok,data} 包装），handler 直接转发；
 * 异常由 electron 的 invoke 机制 reject，渲染层 catch（数据型通道纪律）。
 */
import { ipcMain } from 'electron';
import * as facade from './index';

export function registerRpaIpc(): void {
  ipcMain.handle('rpa:comments', (_e, query) => facade_rpaComments(query));
  ipcMain.handle('rpa:runs', (_e, limit) => facade.listRuns(limit ?? 50));
  ipcMain.handle('rpa:approve', (_e, ids: string[]) => facade.reviewApprove(ids));
  ipcMain.handle('rpa:ignore', (_e, ids: string[]) => facade.reviewIgnore(ids));
  ipcMain.handle('rpa:purge', (_e, days?: number) => facade.purgeByRetention(days));
}

/** 评论查询（避免把 db 细节暴露到 index 出口，单独封装） */
function facade_rpaComments(query?: Parameters<typeof import('./db').captureStore.listComments>[0]) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { captureStore } = require('./db') as typeof import('./db');
  return captureStore.listComments(query ?? {});
}
