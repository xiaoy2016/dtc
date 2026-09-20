/** 投放编排 —— adapter 分发 + 浏览器登录 */
import type {
  ChannelAccountInput,
  ChannelPublishPayload,
  ChannelPublishResult,
  ChannelTestResult,
} from '../../shared/contract';
import {
  accountList,
  accountRemove,
  accountSave,
  accountGet,
} from './account-store';
import { describeAll, getAdapter } from './core/registry';
import { browserLogin, getOrCreateContainer, destroyContainer, getLoginUrl } from './browser';
import { listContainers } from './browser/container';

export { describeAll };

export function listAccounts() { return accountList(); }
export function saveAccount(input: ChannelAccountInput) { return accountSave(input); }
export function removeAccount(id: string) { destroyContainer(id); return accountRemove(id); }

/**
 * 连接测试：按 mode 分流
 *   api 模式 → adapter.testConnection（实调平台 API 验证凭证）
 *   semi-auto 模式 → browserLogin（弹窗口扫码 + Cookie 持久化）
 */
export async function testConnection(id: string): Promise<ChannelTestResult> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };

  const adapter = getAdapter(account.platform);
  if (account.mode === 'api' && adapter?.testConnection) {
    return adapter.testConnection(id);
  }
  // semi-auto 或无 adapter → 走浏览器登录
  const r = await browserLogin(account.id, account.name, account.platform);
  return { ok: r.ok, message: r.message };
}

/** 登录测试（浏览器扫码，所有渠道统一入口） */
export async function testLogin(id: string) {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };
  return browserLogin(account.id, account.name, account.platform);
}

/**
 * 直投发布：仅 api 模式账号可用
 *   adapter 有 publish → 实调平台 API
 *   无 publish / semi-auto → 返回提示走发布包
 */
export async function publish(id: string, payload: ChannelPublishPayload): Promise<ChannelPublishResult> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };

  const adapter = getAdapter(account.platform);
  if (account.mode === 'api' && adapter?.publish) {
    return adapter.publish(id, payload);
  }

  // semi-auto 模式 → 打开平台发布页，用户手动粘贴
  if (account.mode === 'semi-auto') {
    const c = getOrCreateContainer(account.id, account.name, account.platform);
    const desc = adapter?.descriptor;
    const url = desc?.manualEntry?.url ?? getLoginUrl(account.platform);
    c.win.webContents.loadURL(url);
    return {
      ok: false,
      message: `半自动模式：已打开${desc?.label ?? account.platform}发布页，请在窗口中手动粘贴发布。${desc?.manualEntry?.steps ? '步骤：' + desc.manualEntry.steps.join(' → ') : ''}`,
    };
  }

  return { ok: false, message: `渠道 ${account.platform} 未实现发布功能` };
}

/* ---------- 浏览器登录窗口管理 ---------- */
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
/**
 * 登录态检测：按渠道类型分流
 *   api 模式 → 凭证已通过连接测试即视为已登录
 *   浏览器模式 → 读取已打开窗口的当前 URL，按 descriptor.loginSuccess.urlPattern 判定
 */
export async function checkLoginStatus(
  accountId: string
): Promise<{ loggedIn: boolean; currentUrl?: string; reason?: string }> {
  const account = accountGet(accountId);
  if (!account) return { loggedIn: false, reason: '账号不存在' };

  if (account.mode === 'api') {
    const ok = account.status === 'connected';
    return {
      loggedIn: ok,
      reason: ok ? undefined : '凭证尚未验证，请先做「连接测试」',
    };
  }

  const adapter = getAdapter(account.platform);
  const rule = adapter?.descriptor?.loginSuccess;
  const container = listContainers().find((c) => c.accountId === accountId);
  if (!container) {
    return { loggedIn: false, reason: '未打开登录窗口，请先点击「登录测试」扫码' };
  }

  const currentUrl = container.win?.webContents?.getURL?.() ?? '';
  if (!currentUrl) return { loggedIn: false, reason: '窗口尚未加载完成' };

  if (rule?.urlPattern && new RegExp(rule.urlPattern).test(currentUrl)) {
    return { loggedIn: true, currentUrl };
  }
  return {
    loggedIn: false,
    currentUrl,
    reason: rule?.urlPattern
      ? '当前页面未命中登录成功判定，请完成扫码后再检测'
      : '该渠道未声明登录判定规则，请使用「登录测试」',
  };
}

/** 列出当前打开的浏览器登录窗口 */
export function listOpenLoginWindows() {
  return listContainers().map((c) => ({
    accountId: c.accountId,
    platform: c.platform,
  }));
}
