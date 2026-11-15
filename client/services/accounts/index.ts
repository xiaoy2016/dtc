/**
 * 采集账号域（ADR-0021 · T-AC-001）—— 域 facade
 *
 * 职责：
 * - 账号 CRUD 转发（collector_accounts，见 account-store）
 * - 登录窗口管理：BrowserWindow 扫码 + Cookie 持久化（复用 publish/browser
 *   基建——T-DL-002 删除的是 channel-config UI，主进程登录窗基建原位保留）
 * - 会话健康度：partition 会话存在性（persist:channel-<id> 分区在本进程
 *   已建立过，即用户至少完成过一次扫码登录）+ last_checked（见 account-store）
 * - 启动登录态探测（T-AC-010）：分区 Cookie 直读 + 提示名命中判定，
 *   失效自动置 expired；新增失效经 accounts:loginExpired 事件推渲染层提醒
 *
 * 消费方：mining/cruise、mining/index 经 accountGet 取采集会话账号；
 * 渲染层经 accounts:* IPC 通道（preload bridge.accounts）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app, session } from 'electron';
import type { AccountStatus, CollectorAccount, CollectorAccountInput } from '../../shared/contract';
import {
  accountList,
  accountGet,
  accountRemove,
  accountSave,
  accountUpdateStatus,
  accountSetEnabled,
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
const loginWatchedSessions = new WeakSet<Electron.Session>();

/**
 * 登录窗 cookie 实时监听（T-FIX-009，用户拍板「就登录和退出」的行为闭环）：
 * 平台页内点「退出」后提示 cookie 消失 → 立即落「未登录」；扫码成功 cookie 出现 →
 * 立即落「已登录」（不必等关窗判定）。WeakSet 按 session 防重复注册（同分区多次开窗）。
 * 边界：平台退出不删本地 cookie 只吊销服务端会话时无法感知（cookie 在=已登录），
 * 此时走「重新登录」强制清数据。
 */
function watchLoginWindow(
  id: string,
  platform: string,
  nativeWin: Electron.BrowserWindow
): void {
  const ses = nativeWin.webContents.session;
  if (loginWatchedSessions.has(ses)) return;
  loginWatchedSessions.add(ses);
  const hints = LOGIN_COOKIE_HINTS[platform] ?? [];
  const rejudge = async () => {
    try {
      if (nativeWin.isDestroyed()) return;
      const cookies = await ses.cookies.get({});
      const hit =
        hints.length === 0
          ? cookies.length > 0
          : cookies.some((c) => hints.some((h) => c.name.includes(h)));
      const cur = accountGet(id);
      if (!cur) return;
      const next: AccountStatus = hit ? 'connected' : 'unverified';
      if (cur.status !== next) accountUpdateStatus(id, next);
    } catch {
      /* 读取竞态：忽略，等下一次 change */
    }
  };
  ses.cookies.on('changed', (_e, cookie) => {
    // 只对提示名相关 cookie 反应，过滤登录页噪音
    if (hints.length > 0 && !hints.some((h) => cookie.name.includes(h))) return;
    void rejudge();
  });
}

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

/** 参与巡航开关（T-AC-010）：仅动 enabled，不触碰登录态健康度 */
export function setAccountEnabled(id: string, enabled: boolean): void {
  accountSetEnabled(id, enabled);
}

/* ---------- 启动登录态探测（T-AC-010 · 轻探测，不开窗） ---------- */

export interface LoginProbeDelta {
  /** 本轮新增失效（connected → expired），供渲染层主动提醒 */
  expired: Array<{ id: string; name: string; platform: string }>;
  /** 会话恢复自愈（unverified/expired → connected） */
  recovered: Array<{ id: string; name: string; platform: string }>;
}

/**
 * 启动登录态探测：对「本机会话已建立」的账号做分区 Cookie 直读 + 提示名命中判定。
 * 不开隐形窗、不加载网络页（cookie 随分区持久化，内存 session 即可读）——
 * 提示名映射与 T-FIX-006 登录窗关闭判定同源同语义。
 * 状态机：connected+无命中 → expired（失效自动置位）；unverified/expired+命中 → connected（自愈）；
 * 命中且状态不变 → 仅刷新 last_checked；无分区 → 不动（从未登录过）。
 * 服务端吊销类失效不在此探测范围（需加载平台页，易触发风控），由巡航运行时暴露。
 */
export async function verifyAccountSessions(): Promise<LoginProbeDelta> {
  const delta: LoginProbeDelta = { expired: [], recovered: [] };
  const now = new Date().toISOString();
  for (const account of accountList()) {
    if (!partitionAlive(account.id)) continue;
    let hit: boolean;
    try {
      const cookies = await session
        .fromPartition(`persist:channel-${account.id}`)
        .cookies.get({});
      const hints = LOGIN_COOKIE_HINTS[account.platform] ?? [];
      hit =
        hints.length === 0
          ? cookies.length > 0
          : cookies.some((c) => hints.some((h) => c.name.includes(h)));
    } catch {
      continue; // 会话读取失败：本轮跳过，不误判
    }
    if (account.status === 'connected' && !hit) {
      accountUpdateStatus(account.id, 'expired', now);
      delta.expired.push({ id: account.id, name: account.name, platform: account.platform });
    } else if (account.status !== 'connected' && hit) {
      accountUpdateStatus(account.id, 'connected', now);
      delta.recovered.push({ id: account.id, name: account.name, platform: account.platform });
    } else if (hit) {
      accountUpdateStatus(account.id, account.status as CollectorAccount['status'], now);
    }
  }
  return delta;
}

/* ---------- 账号登录窗口管理 ---------- */

/**
 * 打开登录窗（T-FIX-008 用户拍板：重新登录 = 清除数据重置状态）：
 * ① 关掉该账号既有浏览器窗并等销毁落定（win.destroy 后 cookie 回写异步——
 *    直接清会被回写竞态盖回去，这正是「登录状态没有清」的根因）；
 * ② 开新窗，在<b>新窗自己的 session</b> 上清理（与窗口同对象，杜绝分区名错位）；
 * ③ 读回校验：仍有 cookie（销毁回写竞态残留）再补一刀；
 * ④ 状态重置为未登录，再加载登录页。清理失败不阻塞重新登录（扫码后关窗判定链
 *    会按新 cookie 覆盖状态兜底）。
 */
export async function openLoginWindow(accountId: string) {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };
  destroyContainer(accountId);
  await new Promise((r) => setTimeout(r, 300)); // 等旧窗销毁与 cookie 回写落定
  const c = getOrCreateContainer(account.id, account.name, account.platform);
  const ses = c.win.webContents.session;
  try {
    await ses.clearStorageData({});
    if ((await ses.cookies.get({})).length > 0) {
      // 销毁回写竞态残留：只补清 cookie 一项
      await ses.clearStorageData({ storages: ['cookies'] });
    }
    await ses.clearCache();
  } catch {
    /* 清理失败不阻塞 */
  }
  if (account.status !== 'unverified') accountUpdateStatus(accountId, 'unverified');
  c.win.webContents.loadURL(getLoginUrl(account.platform));
  // 登录窗关闭时按 cookie 判定登录态并落库（T-FIX-006；WeakSet 防重复注册）
  // 窗口模式 c.win 即原生 BrowserWindow（类型被 ContainerHost 包装）；内嵌模式无 close 语义，跳过
  const nativeWin = c.win as unknown as Electron.BrowserWindow;
  if (!c.embedded && typeof nativeWin.on === 'function') {
    watchLoginWindow(account.id, account.platform, nativeWin);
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
