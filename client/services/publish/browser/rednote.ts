/**
 * 小红书 —— 扫码登录
 *
 * 真实 DOM（2025-09 dump 确认）：
 *   www.xiaohongshu.com/explore
 *   → 页面自动弹登录弹窗（.code-area + .qrcode-img 二维码）
 *   → 用户扫码 → .login-btn 元素消失 → 登录成功
 */
import type { BrowserContainer } from './container';
import { waitUrl, setState, sleepWaitUrl, runJs, clearSessionCookies } from './container';

export const LOGIN_URL = 'https://www.xiaohongshu.com/explore';

export async function rednoteLogin(c: BrowserContainer) {
  setState(c.accountId, 'navigating');
  await c.win.webContents.loadURL(LOGIN_URL);
  await waitUrl(c, 'xiaohongshu.com', 15_000);
  await sleepWaitUrl(c, 5000);

  // Cookie 有效 → .login-btn 已经不存在
  const alreadyLoggedIn = await runJs(c, `
    (() => {
      const btn = document.querySelector('.login-btn, [class*="login-btn"]');
      return !btn || btn.offsetParent === null;
    })()
  `);

  if (alreadyLoggedIn) {
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: 'Cookie 复用，已登录', loggedIn: true, cached: true };
  }
  // 登录按钮仍在 → 未登录：清空历史残留 Cookie（CH-09）
  await clearSessionCookies(c);

  setState(c.accountId, 'waiting-human');

  // 等登录成功：.login-btn 消失
  try {
    await runJs(c, `
      new Promise((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
          const btn = document.querySelector('.login-btn, [class*="login-btn"]');
          const gone = !btn || btn.offsetParent === null;
          if (gone) return resolve('ok');
          if (Date.now() - start > 300000) return reject(new Error('timeout'));
          setTimeout(tick, 1000);
        };
        tick();
      })
    `);
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: '登录成功', loggedIn: true, cached: false };
  } catch (e: any) {
    setState(c.accountId, 'error');
    // 失败 = 未登录：清理本次尝试残留的 Cookie
    await clearSessionCookies(c);
    return { ok: false, message: e?.message ?? '登录超时', loggedIn: false, cached: false };
  }
}
