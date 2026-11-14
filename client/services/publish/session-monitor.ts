/**
 * 账号会话（浏览器数据）监控 —— OP-26 核心能力
 *
 * 数据模型：每个渠道账号一个持久化 session partition（persist:channel-<accountId>），
 * 登录产生的 Cookie 长期落盘。本模块负责这份数据的「监控 + 维护」：
 *
 * 1. 快照（无窗口，零打扰）：读取 partition 的 Cookie 清单——数量、域分布、
 *    关键会话 Cookie 是否存在、最早过期时间；用于轻量巡检与 UI 展示。
 * 2. 深度探测（隐形窗口）：加载平台首页，按 descriptor.loginSuccess 规则
 *    判定登录态是否仍有效；有效 → connected，失效 → expired（自动降级 + 通知）。
 * 3. 定时巡检：每 15 分钟对所有「已连接」账号做快照巡检；
 *    Cookie 数据消失 → 自动降级 expired 并发系统通知，提醒重新扫码。
 * 4. 维护动作：清理残留 Cookie（clearSessionCookies）+ 重新扫码续期。
 *
 * 登录态复用链路：渠道配置扫码一次 → Cookie 持久化 → 后续投放/发布脚本
 * 直接复用（browserLogin 幂等命中 cached），无需用户重复扫码。
 */
import { session } from 'electron';
import { getOrCreateContainer, clearSessionCookies, setState } from './browser/container';
import { getLoginUrl } from './browser';
import { getAdapter } from './core/registry';
import {
  accountList,
  accountGet,
  accountUpdateStatus,
} from './account-store';

/** 各平台登录态所在域（Cookie 监控的目标域） */
const PLATFORM_COOKIE_DOMAINS: Record<string, string> = {
  OfficialAccount: 'mp.weixin.qq.com',
  WeChatChannels: 'channels.weixin.qq.com',
  TikTok: 'creator.douyin.com',
  Kuaishou: 'cp.kuaishou.com',
  RedNote: 'creator.xiaohongshu.com',
};

export function cookieDomainOf(platform: string): string {
  return PLATFORM_COOKIE_DOMAINS[platform] ?? '';
}

export interface SessionSnapshot {
  accountId: string;
  platform: string;
  /** 平台域下 Cookie 总数（0 = 无会话数据，登录态必然失效） */
  cookieCount: number;
  /** 关键域命中（与平台登录域一致的 Cookie 数） */
  domainCookieCount: number;
  /** Cookie 最早过期时间（null = 有会话级 Cookie，无明确过期） */
  earliestExpiry: string | null;
  /** 距最早过期还有多久（毫秒，null 同上） */
  expiresInMs: number | null;
  /** 快照判定：none=无数据 / present=有会话数据 */
  verdict: 'none' | 'present';
  checkedAt: string;
}

/** 快照：读取 partition Cookie 清单（不开窗口，零打扰） */
export async function getSessionSnapshot(accountId: string): Promise<SessionSnapshot> {
  const account = accountGet(accountId);
  if (!account) throw new Error('账号不存在');
  const platform = account.platform;
  const partition = `persist:channel-${accountId}`;
  const ses = session.fromPartition(partition, { cache: true });
  const domain = cookieDomainOf(platform);
  const all = await ses.cookies.get({});
  const domainCookies = domain ? all.filter((ck) => ck.domain?.includes(domain.replace(/^https?:\/\//, ''))) : all;

  const expiries = domainCookies
    .map((ck) => ck.expirationDate)
    .filter((v): v is number => typeof v === 'number');
  const earliest = expiries.length ? Math.min(...expiries) : null;

  return {
    accountId,
    platform,
    cookieCount: all.length,
    domainCookieCount: domainCookies.length,
    earliestExpiry: earliest ? new Date(earliest * 1000).toISOString() : null,
    expiresInMs: earliest ? earliest * 1000 - Date.now() : null,
    verdict: domainCookies.length > 0 ? 'present' : 'none',
    checkedAt: new Date().toISOString(),
  };
}

export interface ProbeResult {
  ok: boolean;
  loggedIn: boolean;
  message: string;
  snapshot?: SessionSnapshot;
}

/**
 * 深度探测：隐形窗口加载平台首页，按 loginSuccess 规则判定登录态。
 * 有效 → 账号置 connected；失效 → 置 expired。全程不弹到前台。
 */
export async function probeLogin(accountId: string): Promise<ProbeResult> {
  const account = accountGet(accountId);
  if (!account) return { ok: false, loggedIn: false, message: '账号不存在' };

  const adapter = getAdapter(account.platform);
  const rule = adapter?.descriptor?.loginSuccess;
  const c = getOrCreateContainer(account.id, account.name, account.platform, { hidden: true });

  try {
    // 隐形探测：复用 container 状态标题，不弹窗
    setState(c.accountId, 'verifying');
    await c.win.webContents.loadURL(getLoginUrl(account.platform));
    await new Promise((r) => setTimeout(r, 3500 + Math.random() * 1500));

    const url = c.win.webContents.getURL();
    const loggedIn = rule?.urlPattern ? new RegExp(rule.urlPattern).test(url) : url.includes('cgi-bin/');
    const snapshot = await getSessionSnapshot(account.id);

    if (loggedIn) {
      accountUpdateStatus(account.id, 'connected');
      return { ok: true, loggedIn: true, message: '登录态有效（已复用）', snapshot };
    }
    // 登录态失效：清残留数据（下次扫码干净起步）+ 状态降级
    await clearSessionCookies(c);
    accountUpdateStatus(account.id, 'expired');
    return {
      ok: true,
      loggedIn: false,
      message: '登录态已失效（Cookie 过期或被平台下线），已标记待重新扫码',
      snapshot,
    };
  } catch (e: any) {
    return { ok: false, loggedIn: false, message: e?.message ?? '探测失败' };
  }
}

/* ------------------------------ 定时巡检 ------------------------------ */

let monitorTimer: NodeJS.Timeout | null = null;
const NOTIFY: Array<(title: string, body: string) => void> = [];

/** 注册巡检通知回调（main 启动时注入系统通知） */
export function onSessionAlert(fn: (title: string, body: string) => void) {
  NOTIFY.push(fn);
}

/** 巡检一轮：所有 connected 的半自动账号做 Cookie 快照，数据消失即降级 + 通知 */
async function inspectAll(): Promise<void> {
  const accounts = accountList().filter((a) => a.status === 'connected' && a.mode === 'semi-auto');
  for (const a of accounts) {
    try {
      const snap = await getSessionSnapshot(a.id);
      if (snap.verdict === 'none') {
        accountUpdateStatus(a.id, 'expired');
        for (const fn of NOTIFY) {
          fn('渠道登录态已失效', `${a.name}（${a.platform}）的登录数据已消失，请到「渠道配置」重新扫码登录`);
        }
      }
    } catch (e) {
      console.warn(`[session-monitor] ${a.name} 巡检失败:`, (e as Error).message);
    }
  }
}

/** 启动定时巡检（main ready 时调用；15 分钟一轮，首轮延迟 1 分钟） */
export function startSessionMonitor(): void {
  if (monitorTimer) return;
  setTimeout(() => void inspectAll(), 60_000);
  monitorTimer = setInterval(() => void inspectAll(), 15 * 60_000);
  console.log('[session-monitor] 登录态定时巡检已启动（15min）');
}

export function stopSessionMonitor(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

/** 维护动作：清理某账号的残留 Cookie（下次扫码干净起步）；已验证状态一并取消 */
export async function clearAccountSession(accountId: string): Promise<{ ok: boolean; message: string }> {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };
  const c = getOrCreateContainer(account.id, account.name, account.platform, { hidden: true });
  await clearSessionCookies(c);
  // OP-26：会话数据已清空 → 「已验证/已失效」状态取消，回到未验证（需重新扫码）
  accountUpdateStatus(account.id, 'unverified');
  try {
    setState(account.id, 'idle');
    c.win.hide();
  } catch {}
  return { ok: true, message: '已清理会话数据并取消验证状态，请重新扫码登录' };
}
