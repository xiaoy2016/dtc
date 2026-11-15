/**
 * 采集账号域（ADR-0021 · T-AC-001）—— 域 facade
 *
 * 职责：
 * - 账号 CRUD 转发（collector_accounts，见 account-store）
 * - 登录窗口管理：BrowserWindow 扫码 + Cookie 持久化（复用 publish/browser
 *   基建——T-DL-002 删除的是 channel-config UI，主进程登录窗基建原位保留）
 * - 会话健康度：partition 会话存在性（persist:channel-<id> 分区在本进程
 *   已建立过，即用户至少完成过一次扫码登录）+ last_checked（见 account-store）
 *
 * 消费方：mining/cruise、mining/index 经 accountGet 取采集会话账号；
 * 渲染层经 accounts:* IPC 通道（preload bridge.accounts）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { CollectorAccount, CollectorAccountInput } from '../../shared/contract';
import {
  accountList,
  accountGet,
  accountRemove,
  accountSave,
  accountUpdateStatus,
} from './account-store';
import { getOrCreateContainer, destroyContainer, getLoginUrl } from '../publish/browser';
import { listContainers } from '../publish/browser/container';

/* 登录态判定 cookie 提示名（T-FIX-006）：登录窗关闭时按命中与否置 connected/unverified。
   无映射的平台（微信系）用「分区存在任一 cookie」兜底。 */
const LOGIN_COOKIE_HINTS: Record<string, string[]> = {
  TikTok: ['sessionid', 'sid_guard'],
  RedNote: ['web_session'],
  Kuaishou: ['kuaishou.server.web_st', 'passToken'],
};

const loginMarkedWindows = new WeakSet<Electron.BrowserWindow>();

async function markLoginFromCookies(accountId: string, platform: string, win: Electron.BrowserWindow) {
  if (loginMarkedWindows.has(win) || win.isDestroyed()) return;
  loginMarkedWindows.add(win);
  const hints = LOGIN_COOKIE_HINTS[platform] ?? [];
  try {
    const cookies = await win.webContents.session.cookies.get({});
    const hit =
      hints.length === 0
        ? cookies.length > 0
        : cookies.some((c) => hints.some((h) => c.name.includes(h)));
    accountUpdateStatus(accountId, hit ? 'connected' : 'unverified');
  } catch {
    /* 会话销毁竞态：忽略，保留原状态 */
  }
}

/**
 * partition 会话存在性：persist:channel-<id> 分区的存储目录是否已在本机落盘。
 * fromPartition 首次使用即建目录，且随应用重启持久存在——「完成过一次扫码登录」
 * 的可靠信号（优于进程内 session 注册表，重启后依然有效）。
 */
function partitionAlive(accountId: string): boolean {
  try {
    return fs.existsSync(
      path.join(app.getPath('userData'), 'Partitions', `channel-${accountId}`)
    );
  } catch {
    return false;
  }
}

/** 账号列表（含会话健康度：sessionAlive 由分区存在性下发，lastChecked 随行） */
export function listAccounts(): CollectorAccount[] {
  return accountList().map((a) => ({ ...a, sessionAlive: partitionAlive(a.id) }));
}

export function saveAccount(input: CollectorAccountInput) {
  return accountSave(input);
}

/** 删除账号：先关其登录/执行窗（会话分区磁盘留存随账号记录一并失效） */
export function removeAccount(id: string) {
  destroyContainer(id);
  return accountRemove(id);
}

/* ---------- 账号登录窗口管理 ---------- */

export function openLoginWindow(accountId: string) {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };
  const c = getOrCreateContainer(account.id, account.name, account.platform);
  c.win.webContents.loadURL(getLoginUrl(account.platform));
  // 登录窗关闭时按 cookie 判定登录态并落库（T-FIX-006；WeakSet 防重复注册）
  // 窗口模式 c.win 即原生 BrowserWindow（类型被 ContainerHost 包装）；内嵌模式无 close 语义，跳过
  const nativeWin = c.win as unknown as Electron.BrowserWindow;
  if (!c.embedded && typeof nativeWin.on === 'function') {
    nativeWin.on('close', () => {
      void markLoginFromCookies(account.id, account.platform, nativeWin);
    });
  }
  return { ok: true, message: '已打开登录窗口，请扫码' };
}

export function closeLoginWindow(accountId: string) {
  destroyContainer(accountId);
  return { ok: true, message: '已关闭' };
}

/** 列出当前打开的浏览器登录窗口 */
export function listOpenLoginWindows() {
  return listContainers().map((c) => ({
    accountId: c.accountId,
    platform: c.platform,
  }));
}
