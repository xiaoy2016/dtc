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
  accountUpdateStatus,
} from './account-store';
import { describeAll, getAdapter } from './core/registry';
import { browserLogin, getOrCreateContainer, destroyContainer, getLoginUrl } from './browser';
import { getPublishScript } from './browser/publish-script';
import { listContainers } from './browser/container';
import {
  getSessionSnapshot,
  probeLogin,
  clearAccountSession,
  startSessionMonitor,
  onSessionAlert,
  type SessionSnapshot,
} from './session-monitor';

export { describeAll };
export {
  getSessionSnapshot,
  probeLogin,
  clearAccountSession,
  startSessionMonitor,
  onSessionAlert,
};
export type { SessionSnapshot };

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

/**
 * 登录/连接测试（所有渠道统一入口）：
 *   api 模式 → adapter.testConnection（实调平台 API 验证凭证）
 *   semi-auto 模式 → browserLogin（弹窗口扫码 + Cookie 持久化）
 * 验证成功即标记为「已验证」(connected)。
 */
export async function testLogin(id: string) {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };

  const adapter = getAdapter(account.platform);

  // API 模式：实调平台凭证验证
  if (account.mode === 'api' && adapter?.testConnection) {
    const r = await adapter.testConnection(id);
    if (r.ok) {
      accountUpdateStatus(id, 'connected');
    } else {
      accountUpdateStatus(id, 'expired');
    }
    return { ok: r.ok, message: r.message, browserOpened: false };
  }

  // 半自动模式：浏览器扫码登录
  const r = await browserLogin(account.id, account.name, account.platform);
  if (r.ok) {
    accountUpdateStatus(id, 'connected');
  } else if (r.message.startsWith('登录超时')) {
    accountUpdateStatus(id, 'expired');
  }
  return { ...r, browserOpened: true };
}

/**
 * 投放执行：按账号投放模式分流
 *   api 模式 + adapter.publish → 实调平台 API 直投
 *   semi-auto 模式 → 打开平台发布页并返回结构化指引（发布包内容跟随由渲染层编排）
 */
export async function publish(id: string, payload: ChannelPublishPayload): Promise<ChannelPublishResult> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };

  const adapter = getAdapter(account.platform);
  if (account.mode === 'api' && adapter?.publish) {
    const r = await adapter.publish(id, payload);
    return { ...r, mode: 'api' };
  }

  // semi-auto 模式 → 打开平台发布页，用户手动粘贴；返回结构化指引供渲染层发布包跟随
  if (account.mode === 'semi-auto') {
    const c = getOrCreateContainer(account.id, account.name, account.platform);
    const desc = adapter?.descriptor;
    const url = desc?.manualEntry?.url ?? getLoginUrl(account.platform);
    c.win.webContents.loadURL(url);
    return {
      ok: true,
      message: `半自动模式：已打开${desc?.label ?? account.platform}发布页，请在窗口中手动粘贴发布。${desc?.manualEntry?.steps ? '步骤：' + desc.manualEntry.steps.join(' → ') : ''}`,
      mode: 'semi-auto',
      publishUrl: url,
      steps: desc?.manualEntry?.steps,
    };
  }

  return { ok: false, message: `渠道 ${account.platform} 未实现发布功能` };
}

/* ---------- 渠道发布脚本（OP-24：半自动架构的自动化发布动作） ---------- */

/**
 * 发布脚本 · 第一步：幂等登录 + 仿人工填充内容（不发送）。
 * 已登录 → Cookie 直接复用；未登录 → 弹窗扫码；之后脚本按渠道 DOM 填充。
 */
export async function browserPublishFill(
  id: string,
  payload: ChannelPublishPayload
): Promise<{ ok: boolean; message: string; readyToSend?: boolean }> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };
  const script = getPublishScript(account.platform);
  if (!script) {
    return {
      ok: false,
      message: '该渠道发布脚本训练中，请先用「打开平台发布页」手动复制发布',
    };
  }
  // 幂等登录：Cookie 有效直接复用，失效弹窗扫码
  const login = await browserLogin(account.id, account.name, account.platform);
  if (!login.ok) return { ok: false, message: login.message };
  const c = getOrCreateContainer(account.id, account.name, account.platform);
  return script.fill(c, payload);
}

/**
 * 发布脚本 · 第二步：触发发送。平台安全确认（扫码 / 验证码）由人在窗口内完成，
 * 脚本不代点确认（防风控）；完成后由渲染层回填作品链接。
 */
export async function browserPublishSend(
  id: string
): Promise<{ ok: boolean; message: string; url?: string }> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };
  const script = getPublishScript(account.platform);
  if (!script) {
    return { ok: false, message: '该渠道发布脚本训练中，请手动在平台完成发布后回填链接' };
  }
  const c = getOrCreateContainer(account.id, account.name, account.platform);
  return script.send(c);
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
