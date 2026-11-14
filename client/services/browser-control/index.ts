/**
 * 浏览器控制模块 —— 对外统一出口
 *
 * 职责：
 *   1. 会话注册表：跨 IPC 调用持有/复用 BrowserControlSession
 *   2. 标准接口 IPC 注册（browserctl:* 通道）
 *   3. 兼容 re-export：openInAppBrowser 保持旧路径可用
 *
 * 通道清单（渲染层经 bridge.browserctl 调用）：
 *   sessionEnsure / sessionGet / sessionList / sessionClose
 *   navigate / getContent / screenshot / execute / scroll / click / waitUrl / back
 *   patrolStart / patrolStop / patrolStatus
 * 广播事件：browserctl:patrol-progress / browserctl:patrol-result
 */
import { ipcMain } from 'electron';
import type {
  BrowserControlInfo,
  BrowserControlSession,
  BrowserPatrolOptions,
} from './types';
import { createSession, sessionInfo } from './controller';
import {
  getPatrolStatus,
  isPatrolRunning,
  requestPatrolAbort,
  runPatrol,
} from './patrol';

export * from './types';
export { createSession, sessionInfo } from './controller';
export { getPatrolStatus, isPatrolRunning, requestPatrolAbort, runPatrol } from './patrol';
// 兼容出口：旧内置浏览器窗口（凭证获取等）继续可用
export { openInAppBrowser, setBrowserParent } from '../inapp-browser';

/* ---------- 会话注册表 ---------- */

const sessions = new Map<string, BrowserControlSession>();

function aliveOnly(s: BrowserControlSession | undefined): s is BrowserControlSession {
  return Boolean(s && s.isAlive());
}

/** 复用或创建会话 */
export function ensureSession(opts: {
  id?: string;
  mode?: 'window' | 'embedded';
  navigateTo?: string;
}): BrowserControlInfo {
  const id = opts.id?.trim() || 'default';
  const existing = sessions.get(id);
  if (aliveOnly(existing)) {
    if (opts.navigateTo) void existing.navigate(opts.navigateTo).catch(() => {});
    return sessionInfo(existing);
  }
  const s = createSession({ id, ...(opts.mode ? { mode: opts.mode } : {}), ...(opts.navigateTo ? { navigateTo: opts.navigateTo } : {}) });
  sessions.set(id, s);
  return sessionInfo(s);
}

export function getSession(id: string): BrowserControlSession | null {
  return aliveOnly(sessions.get(id)) ? (sessions.get(id) as BrowserControlSession) : null;
}

/** 必须存在的会话（否则抛错，IPC 层回传错误信息） */
function requireSession(id: string): BrowserControlSession {
  const s = getSession(id);
  if (!s) throw new Error(`浏览器控制会话不存在或已关闭: ${id}`);
  return s;
}

export function listSessions(): BrowserControlInfo[] {
  return [...sessions.values()].filter(aliveOnly).map(sessionInfo);
}

export function closeSession(id: string): void {
  const s = sessions.get(id);
  if (s) {
    try { s.close(); } catch {}
    sessions.delete(id);
  }
}

/* ---------- IPC 注册（main.ts registerIpc 时调用） ---------- */

export function registerBrowserControlIpc(): void {
  /** 统一守卫：错误转 { ok:false, message }，不破坏渲染层契约 */
  const safe = <T>(fn: () => T): { ok: true; data: T } | { ok: false; message: string } => {
    try {
      return { ok: true, data: fn() };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  };
  const safeAsync = async <T>(fn: () => Promise<T>) => {
    try {
      return { ok: true as const, data: await fn() };
    } catch (e) {
      return { ok: false as const, message: e instanceof Error ? e.message : String(e) };
    }
  };

  ipcMain.handle('browserctl:sessionEnsure', (_e, opts?: { id?: string; mode?: 'window' | 'embedded'; navigateTo?: string }) =>
    safe(() => ensureSession(opts ?? {}))
  );
  ipcMain.handle('browserctl:sessionGet', (_e, id: string) => safe(() => {
    const s = getSession(id);
    return s ? sessionInfo(s) : null;
  }));
  ipcMain.handle('browserctl:sessionList', () => safe(() => listSessions()));
  ipcMain.handle('browserctl:sessionClose', (_e, id: string) => safe(() => closeSession(id)));

  ipcMain.handle('browserctl:navigate', (_e, id: string, url: string, opts?: { settleMs?: number }) =>
    safeAsync(async () => { await requireSession(id).navigate(url, opts); return true; })
  );
  ipcMain.handle('browserctl:getContent', (_e, id: string, opts?: { screenshot?: boolean; textLimit?: number }) =>
    safeAsync(() => requireSession(id).getContent(opts))
  );
  ipcMain.handle('browserctl:screenshot', (_e, id: string) =>
    safeAsync(() => requireSession(id).screenshot())
  );
  ipcMain.handle('browserctl:execute', (_e, id: string, code: string) =>
    safeAsync(() => requireSession(id).executeJs(code))
  );
  ipcMain.handle('browserctl:scroll', (_e, id: string, px: number) =>
    safeAsync(() => requireSession(id).scrollBy(Number(px) || 0))
  );
  ipcMain.handle('browserctl:click', (_e, id: string, selector: string, opts?: { timeoutMs?: number }) =>
    safeAsync(() => requireSession(id).click(selector, opts))
  );
  ipcMain.handle('browserctl:waitUrl', (_e, id: string, pattern: string, timeoutMs?: number) =>
    safeAsync(() => requireSession(id).waitUrl(pattern, timeoutMs))
  );
  ipcMain.handle('browserctl:back', (_e, id: string) =>
    safeAsync(async () => { await requireSession(id).back(); return true; })
  );

  ipcMain.handle('browserctl:patrolStart', (_e, options: BrowserPatrolOptions) =>
    safeAsync(async () => runPatrol(options))
  );
  ipcMain.handle('browserctl:patrolStop', () => {
    requestPatrolAbort();
    return { ok: true as const, data: true };
  });
  ipcMain.handle('browserctl:patrolStatus', () =>
    safe(() => ({ ...getPatrolStatus(), running: isPatrolRunning() }))
  );
}
