/**
 * 渠道账号域（v0.4 T-DL-003 发布域下线后收缩）
 *
 * 发布能力（adapter 注册表 / 直投 / 发布脚本 / 会话监控 / 发布记录）已随
 * v0.4 内容运营域删除；本文件仅保留获客采集依赖的账号基建：
 * - 渠道账号 CRUD（channel_accounts 表 + safeStorage 凭证加密，见 account-store）
 * - 账号浏览器登录窗口管理（BrowserView 扫码 + Cookie 持久化，见 browser/）
 * 采集链路（mining/cruise、b2b）经 accountGet 取账号、browser/container 取执行窗；
 * 账号域独立拆分（ADR-0021 T-AC-001）时由此迁出。
 */
import type { ChannelAccountInput } from '../../shared/contract';
import { accountList, accountRemove, accountSave, accountGet } from './account-store';
import { getOrCreateContainer, destroyContainer, getLoginUrl } from './browser';
import { listContainers } from './browser/container';

export function listAccounts() { return accountList(); }
export function saveAccount(input: ChannelAccountInput) { return accountSave(input); }
export function removeAccount(id: string) { destroyContainer(id); return accountRemove(id); }

/* ---------- 账号登录窗口管理 ---------- */
export function openLoginWindow(accountId: string) {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };
  const c = getOrCreateContainer(account.id, account.name, account.platform);
  c.win.webContents.loadURL(getLoginUrl(account.platform));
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
