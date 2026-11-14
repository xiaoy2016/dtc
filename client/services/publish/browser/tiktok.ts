/**
 * 抖音创作者中心 —— 扫码登录
 *
 * 真实 DOM（2025-09 dump 确认）：
 *   creator.douyin.com → .login-Wl0dx0 登录卡片
 *   默认就是扫码登录（有"扫码登录 / 验证码登录 / 密码登录" tabs）
 *   扫码后显示"需在手机上进行确认"
 *   成功后 URL 跳 /creator-micro/
 */
import type { BrowserContainer } from './container';
import { waitUrl, setState, sleepWaitUrl, runJs } from './container';

export const LOGIN_URL = 'https://creator.douyin.com/';
const SUCCESS_PATTERN = '/creator-micro/';

export async function tiktokLogin(c: BrowserContainer) {
  setState(c.accountId, 'navigating');
  await c.win.webContents.loadURL(LOGIN_URL);
  await waitUrl(c, 'douyin.com', 15_000);
  await sleepWaitUrl(c, 4000);

  // Cookie 有效 → URL 已经在后台
  const urlNow = c.win.webContents.getURL();
  if (urlNow.includes(SUCCESS_PATTERN)) {
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: 'Cookie 复用，已登录', loggedIn: true, cached: true };
  }

  // 确认登录卡片已渲染（.login-Wl0dx0 或任何含 login 的 div）
  await runJs(c, `
    new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        const card = document.querySelector('.login-Wl0dx0, [class*="login-"], [class*="Login"]');
        if (card) return resolve('login-ready');
        if (Date.now() - start > 10000) return resolve('no-login-card');
        setTimeout(tick, 300);
      };
      tick();
    })
  `);

  setState(c.accountId, 'waiting-human');

  try {
    await waitUrl(c, SUCCESS_PATTERN, 300_000);
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: '登录成功', loggedIn: true, cached: false };
  } catch (e: any) {
    setState(c.accountId, 'error');
    return { ok: false, message: e?.message ?? '登录超时', loggedIn: false, cached: false };
  }
}
