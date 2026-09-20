/**
 * 快手创作者服务平台 —— 扫码登录
 *
 * 完整链路：
 *   1. loadURL cp.kuaishou.com（首页）
 *   2. Cookie 有效 → URL 自动跳 /profile → 成功
 *   3. Cookie 无效 → 点首页的 a.login("立即登录") → 跳 passport（带 callback 参数，合法）
 *   4. passport 页面 → 自动切到扫码 tab
 *   5. 等 URL 跳回 cp.kuaishou.com（不含 passport）→ 成功
 */
import type { BrowserContainer } from './container';
import { setState, sleepWaitUrl, runJs } from './container';

// dump 真实数据：直接带合法 callback 参数，跳过首页点按钮
// 之前直接跳 passport.kuaishou.com 被风控拦截，必须过 cp.kuaishou.com 中转
export const LOGIN_URL = 'https://cp.kuaishou.com/rest/infra/logout?sid=kuaishou.web.cp.api&followUrl=https%3A%2F%2Fpassport.kuaishou.com%2Fpc%2Faccount%2Flogin%2F%3Fsid%3Dkuaishou.web.cp.api%26callback%3Dhttps%253A%252F%252Fcp.kuaishou.com%252Frest%252Finfra%252Fsts%253FfollowUrl%253Dhttps%25253A%25252F%25252Fcp.kuaishou.com%25252Fprofile%2526setRootDomain%253Dtrue';

export async function kuaishouLogin(c: BrowserContainer) {
  setState(c.accountId, 'navigating');
  await c.win.webContents.loadURL(LOGIN_URL);
  await sleepWaitUrl(c, 5000);

  // Cookie 有效检测：只看正向 URL 信号（必须跳了具体后台路径）
  // 绝对不能用"没有 login 按钮"做判定——页面没渲染完也会返回 false
  const urlNow = c.win.webContents.getURL();
  const isLoggedIn = (
    urlNow.includes('cp.kuaishou.com') && !urlNow.includes('passport') &&
    (urlNow.includes('/profile') || urlNow.includes('/article') ||
     urlNow.includes('/creator') || urlNow.includes('/content') ||
     urlNow.includes('/overview') || urlNow.includes('/manage') ||
     urlNow.includes('/data') || urlNow.includes('/workbench'))
  );
  if (isLoggedIn) {
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: 'Cookie 复用，已登录', loggedIn: true, cached: true };
  }
  // 到这里说明：URL 还在首页 或 在 passport → 肯定没登录，继续扫码流程

  // 直接 loadURL 就是 passport 登录页了，不需要首页点击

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
  console.log('快手切扫码 tab:', switchResult);

  await sleepWaitUrl(c, 1500);

  setState(c.accountId, 'waiting-human');

  try {
    // 等 URL 从 passport 跳回 cp.kuaishou.com
    await new Promise<void>((resolve, reject) => {
      const start = Date.now();
      const tick = setInterval(() => {
        const url = c.win.webContents.getURL();
        if (url.includes('cp.kuaishou.com') && !url.includes('passport')) {
          clearInterval(tick); resolve();
        } else if (Date.now() - start > 300_000) {
          clearInterval(tick); reject(new Error('登录超时'));
        }
      }, 500);
      c.closedPromise.then(() => { clearInterval(tick); reject(new Error('窗口已关闭')); });
    });
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: '登录成功', loggedIn: true, cached: false };
  } catch (e: any) {
    setState(c.accountId, 'error');
    return { ok: false, message: e?.message ?? '登录超时', loggedIn: false, cached: false };
  }
}
