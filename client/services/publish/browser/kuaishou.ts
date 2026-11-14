/**
 * 快手创作者服务平台 —— 扫码登录
 *
 * 完整链路：
 *   1. loadURL cp.kuaishou.com（首页）
 *   2. Cookie 有效 → URL 自动跳 /profile → 成功
 *   3. Cookie 无效 → 点首页的 a.login("立即登录") → 跳 passport（带 callback 参数，合法）
 *   4. passport 页面 → 自动切到扫码 tab
 *   5. 等 URL 跳回 cp.kuaishou.com（不含 passport）→ 成功
 *
 * 登录成功判据（CH-11）：仅认真实后台路径 URL（/profile、/article 等业务页），
 * 排除 passport 与登出跳转链（/rest/infra/logout、/rest/infra/sts、followUrl=/callback= 参数）——
 * 跳转链中间态 /profile 是壳页面，曾被误判为「已登录」造成假阳性免扫码通过。
 * 两段式流程（CH-11 第三轮）：
 *   ① 先访问首页 HOME_URL（不销毁会话）——登录态有效时自动跳后台 → 3 秒二次确认后免扫码复用；
 *   ② 确认未登录后才走 LOGIN_URL（主动登出中转链）进 passport 扫码，清 Cookie 在 loadURL 之前执行。
 * Cookie 永不参与判定；失效 Cookie 在确认未登录时清理（CH-09）。
 */
import type { BrowserContainer } from './container';
import { setState, sleepWaitUrl, runJs, clearSessionCookies } from './container';

// dump 真实数据：直接带合法 callback 参数，跳过首页点按钮
// 之前直接跳 passport.kuaishou.com 被风控拦截，必须过 cp.kuaishou.com 中转
// ⚠️ LOGIN_URL 是主动登出端点：仅用于已确认未登录后的扫码流程，不得用于登录态检测（CH-11 第三轮）
export const LOGIN_URL = 'https://cp.kuaishou.com/rest/infra/logout?sid=kuaishou.web.cp.api&followUrl=https%3A%2F%2Fpassport.kuaishou.com%2Fpc%2Faccount%2Flogin%2F%3Fsid%3Dkuaishou.web.cp.api%26callback%3Dhttps%253A%252F%252Fcp.kuaishou.com%252Frest%252Finfra%252Fsts%253FfollowUrl%253Dhttps%25253A%25252F%25252Fcp.kuaishou.com%25252Fprofile%2526setRootDomain%253Dtrue';

/** 首页（不销毁会话）：登录态有效时自动跳后台，用于免扫码复用判定 */
export const HOME_URL = 'https://cp.kuaishou.com/';

/** URL 是否处于登出跳转链（logout/sts 中间态带 followUrl/callback 参数）——一律不算已登录（CH-11） */
function onLogoutChain(url: string): boolean {
  return (
    url.includes('/rest/infra/logout') ||
    url.includes('/rest/infra/sts') ||
    url.includes('followUrl=') ||
    url.includes('callback=')
  );
}

/** URL 是否命中真实后台路径：cp.kuaishou.com 具体业务页，排除 passport 与登出跳转链 */
function isBackendUrl(url: string): boolean {
  if (!url.includes('cp.kuaishou.com') || url.includes('passport')) return false;
  if (onLogoutChain(url)) return false;
  return ['/profile', '/article', '/creator', '/content', '/overview', '/manage', '/data', '/workbench'].some(
    (p) => url.includes(p)
  );
}

export async function kuaishouLogin(c: BrowserContainer) {
  const log = (msg: string) =>
    console.log(`[kuaishou] ${c.accountName}(${c.accountId.slice(-4)}) ${msg}`);

  try {
    // ① 先访问首页（不销毁会话）：登录态有效时会自动跳到后台 → 免扫码复用。
    //    不能直接走 LOGIN_URL——它是主动登出端点，会把有效会话销毁，导致每次测试都要重新扫码（CH-11 第三轮）
    setState(c.accountId, 'navigating');
    await c.win.webContents.loadURL(HOME_URL);
    await sleepWaitUrl(c, 5000);

    // 复用判定：只认真实后台路径，且不在登出跳转链上（CH-11）
    const urlNow = c.win.webContents.getURL();
    log(`复用判定: url=${urlNow} → ${isBackendUrl(urlNow) ? '命中后台' : '未登录'}`);
    if (isBackendUrl(urlNow)) {
      // 二次确认：3 秒后 URL 仍在后台才免扫码通过，防止抓到跳转链中间态（CH-11）
      await sleepWaitUrl(c, 3000);
      const urlRecheck = c.win.webContents.getURL();
      if (isBackendUrl(urlRecheck)) {
        log(`登录态复用成功: ${urlRecheck}`);
        setState(c.accountId, 'done');
        try { c.win.hide(); } catch {}
        return { ok: true, message: '登录态仍有效，已登录', loggedIn: true, cached: true };
      }
      log(`二次确认未通过（跳转中间态）: ${urlRecheck}`);
    }

    // ② 确认未登录：清残留 Cookie 后再走登出中转链到 passport 扫码。
    //    此时服务器会话已无效，LOGIN_URL 的主动登出无副作用；
    //    且清 Cookie 发生在 loadURL 之前，passport 在干净会话下渲染，二维码不受影响
    await clearSessionCookies(c);
    log('已清残留 Cookie，进入扫码登录');
    setState(c.accountId, 'navigating');
    await c.win.webContents.loadURL(LOGIN_URL);
    await sleepWaitUrl(c, 5000);

    // 切到扫码 tab（passport 页面）
    const switchResult = await runJs(c, `
      (() => {
        // 优先找 class*="platform-switch"（dump 确认有）
        const ps = document.querySelector('[class*="platform-switch"]');
        if (ps && (ps.innerText || '').includes('扫码')) {
          ps.click();
          return 'clicked-platform-switch';
        }
        // 找任何文字为"扫码登录"的元素
        const all = document.querySelectorAll('*');
        for (const el of all) {
          const t = (el.innerText || '').trim();
          if (t === '扫码登录' && el.children.length === 0 && el.offsetParent !== null) {
            el.click();
            return 'clicked-scan-text';
          }
        }
        if (ps) { ps.click(); return 'clicked-any-platform-switch'; }
        return 'no-scan-tab';
      })()
    `);
    log(`切扫码 tab: ${switchResult}`);

    await sleepWaitUrl(c, 1500);

    // 确认二维码已渲染（仅供日志诊断，不阻断流程）
    const hasQr = await runJs(c, `
      (() => !!document.querySelector('img[src*="qrcode"], [class*="qrcode"], [class*="QRCode"], iframe[src*="qrcode"]'))()
    `);
    log(`二维码状态: ${hasQr ? 'ready' : '未检测到（可能需要手动切换登录方式）'}`);

    setState(c.accountId, 'waiting-human');

    // 等扫码后 URL 落到真实后台页（sts/passport 等跳转中间态不算，CH-11）
    await new Promise<void>((resolve, reject) => {
      const start = Date.now();
      let polls = 0;
      const tick = setInterval(() => {
        const url = c.win.webContents.getURL();
        polls++;
        if (polls % 20 === 0) log(`轮询中… url=${url}`);
        if (isBackendUrl(url)) {
          clearInterval(tick); resolve();
        } else if (Date.now() - start > 300_000) {
          clearInterval(tick); reject(new Error('登录超时'));
        }
      }, 500);
      c.closedPromise.then(() => { clearInterval(tick); reject(new Error('窗口已关闭')); });
    });
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    log('登录成功');
    return { ok: true, message: '登录成功', loggedIn: true, cached: false };
  } catch (e: any) {
    const message = e?.message ?? '登录超时';
    log(`登录失败: ${message}`);
    setState(c.accountId, 'error');
    // 失败 = 未登录：清理本次尝试残留的 Cookie（用户主动关窗不清理，避免误删刚扫成功的数据）
    if (!message.includes('窗口已关闭')) {
      await clearSessionCookies(c);
    }
    return { ok: false, message, loggedIn: false, cached: false };
  }
}
