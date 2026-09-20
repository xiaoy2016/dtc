/**
 * 微信公众号 —— 扫码登录（固化路径）
 *
 * 真实 DOM（2025-09 dump 确认）：
 *   .login__type__container__scan            ← 扫码登录区（默认显示）
 *     .login__type__container__scan__qrcode  ← 二维码 IMG
 *     "微信扫一扫，选择公众平台账号登录"
 *   .login__type__container__account         ← 账号登录区（隐藏，点 tab 才显示）
 *   .login__type__container__select-type     ← "使用账号登录" tab（A 标签）
 *
 * 完整路径：
 *   1. loadURL mp.weixin.qq.com
 *   2. 等 .login__type__container__scan__qrcode 出现（确认扫码区已渲染）
 *   3. Cookie 有效 → URL 直接跳 cgi-bin/ → 成功
 *   4. Cookie 无效 → 等用户扫码 → URL 变 cgi-bin/ → autoHideOnSuccess
 *   5. 扫码后可能弹"账号分类"对话框 → 等对话框消失（URL 还是 cgi-bin/ 继续）
 */
import type { BrowserContainer } from './container';
import { waitUrl, setState, autoHideOnSuccess, sleepWaitUrl, runJs } from './container';

export const LOGIN_URL = 'https://mp.weixin.qq.com/';
const SUCCESS_PATTERN = 'cgi-bin/';

export async function wechatOaLogin(c: BrowserContainer) {
  setState(c.accountId, 'navigating');
  await c.win.webContents.loadURL(LOGIN_URL);
  await waitUrl(c, 'mp.weixin.qq.com', 15_000);
  await sleepWaitUrl(c, 3000);

  // 确认扫码区已渲染（.login__type__container__scan__qrcode 二维码图片存在）
  // 同时检查 Cookie 有没有效（URL 是否已在后台）
  const urlNow = c.win.webContents.getURL();
  if (urlNow.includes(SUCCESS_PATTERN)) {
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    autoHideOnSuccess(c.accountId);
    return { ok: true, message: 'Cookie 复用，已登录', loggedIn: true, cached: true };
  }

  // 等二维码出现（确保页面完全渲染）
  await runJs(c, `
    new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        const qr = document.querySelector('.login__type__container__scan__qrcode, .qrcode_img, img[src*="qrcode"]');
        if (qr) return resolve('qr-ready');
        if (Date.now() - start > 10000) return resolve('no-qr');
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
    autoHideOnSuccess(c.accountId);
    return { ok: true, message: '登录成功', loggedIn: true, cached: false };
  } catch (e: any) {
    setState(c.accountId, 'error');
    return { ok: false, message: e?.message ?? '登录超时。请在窗口里扫码完成后再重试。', loggedIn: false, cached: false };
  }
}
