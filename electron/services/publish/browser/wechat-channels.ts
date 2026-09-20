/**
 * 微信视频号 —— 扫码登录
 *
 * 真实链路（Electron 窗口观察）：
 *   1. loadURL /platform/login → 302 到 /login.html
 *   2. login.html 渲染二维码（如果显示"加载失败"需点重试）
 *   3. 用户扫码 → 微信手机端确认
 *   4. 成功后 URL 跳转到 /platform/assistant 或其他后台页（SPA 或真实 navigate 都可能）
 *
 * 登录成功判据（任一满足即可）：
 *   A. URL 含 /platform/ 且 不含 login
 *   B. DOM 出现后台元素（.header-user / .assistant-container / 侧边栏菜单项）
 *   C. Cookie 里出现 session 相关 cookie（weixin 域名）
 */
import type { BrowserContainer } from './container';
import { waitUrl, setState, sleepWaitUrl, runJs } from './container';

export const LOGIN_URL = 'https://channels.weixin.qq.com/platform/login';

function log(c: BrowserContainer, msg: string) {
  console.log(`[wechat-channels] ${c.accountName}(${c.accountId.slice(-4)}) ${msg}`);
}

/** 判定是否已登录（URL + DOM + Cookie 三重检测） */
async function detectLoggedIn(c: BrowserContainer): Promise<{ ok: boolean; reason: string }> {
  const url = c.win.webContents.getURL();

  // 规则 A：URL 命中后台路径
  if (url.includes('/platform/') && !url.includes('login')) {
    return { ok: true, reason: `URL 命中后台: ${url}` };
  }

  // 规则 B：DOM 检测（SPA 内部跳转时 URL 不变但 DOM 变了）
  try {
    const domCheck = await c.win.webContents.executeJavaScript(`
      (() => {
        // 后台才有的元素（侧边栏、用户区、工作台）
        const selectors = [
          '[class*="header-user"]',
          '[class*="assistant"]',
          '[class*="sidebar"]',
          '[class*="workbench"]',
          '.platform-container',
          '[class*="platform-left"]',
          // 出现了"首页"、"数据中心"、"内容管理"等侧边栏文字
        ];
        const found = selectors.some(s => !!document.querySelector(s));
        // 额外：检查 body 里有没有这些文字（不区分大小写）
        const text = document.body.innerText || '';
        const hasMenuText = ['数据中心', '内容管理', '作品发布', '助手'].some(
          t => text.includes(t) && !text.includes('登录视频号')
        );
        return { found, hasMenuText };
      })()
    `);
    if (domCheck?.found || domCheck?.hasMenuText) {
      return { ok: true, reason: 'DOM 检测命中后台元素' };
    }
  } catch (e) {
    log(c, `DOM 检测失败: ${(e as Error).message}`);
  }

  // 规则 C：Cookie 检测
  try {
    const ses = c.win.webContents.session;
    const cookies = await ses.cookies.get({ domain: '.weixin.qq.com' });
    // 视频号登录后至少会有多个 cookie（session_id 等）
    const sessionCookies = cookies.filter(
      (ck: any) => ck.name.toLowerCase().includes('session') || ck.name.toLowerCase().includes('sid')
    );
    if (sessionCookies.length > 0) {
      return { ok: true, reason: `Cookie 命中 (${sessionCookies.length} 个 session cookie)` };
    }
    if (cookies.length >= 3) {
      return { ok: true, reason: `Cookie 充足 (${cookies.length} 个 weixin cookie)` };
    }
  } catch (e) {
    log(c, `Cookie 检测失败: ${(e as Error).message}`);
  }

  return { ok: false, reason: `未登录 (url=${url})` };
}

export async function wechatChannelsLogin(c: BrowserContainer) {
  setState(c.accountId, 'navigating');
  log(c, `加载登录页: ${LOGIN_URL}`);
  await c.win.webContents.loadURL(LOGIN_URL);

  // 视频号有 redirect：/platform/login → /login.html
  await waitUrl(c, 'weixin.qq.com', 20_000);
  await sleepWaitUrl(c, 3000);

  const urlNow = c.win.webContents.getURL();
  log(c, `当前 URL: ${urlNow}`);

  // Cookie 复用检测（三重判定）
  const cached = await detectLoggedIn(c);
  if (cached.ok) {
    log(c, `Cookie 复用成功: ${cached.reason}`);
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: `Cookie 复用：${cached.reason}`, loggedIn: true, cached: true };
  }
  log(c, `Cookie 未命中: ${cached.reason}`);

  // 确认二维码是否渲染（或是否有"加载失败"需要手动重试）
  const qrStatus = await runJs(c, `
    new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        const qr = document.querySelector('.login-qrcode-wrap, .qrcode-wrap, [class*="qrcode"], [class*="QRCode"]');
        const retry = document.querySelector('[class*="retry"], [class*="Reload"], .reload, .retry-btn');
        if (qr) return resolve(JSON.stringify({ status: 'qr-ready', hasQr: true }));
        if (retry) return resolve(JSON.stringify({ status: 'need-retry', hasQr: false }));
        if (Date.now() - start > 10000) return resolve(JSON.stringify({ status: 'timeout', hasQr: false }));
        setTimeout(tick, 300);
      };
      tick();
    })
  `);
  log(c, `二维码状态: ${qrStatus}`);

  setState(c.accountId, 'waiting-human');
  log(c, '进入等待扫码阶段（最多 5 分钟）');

  try {
    // 三重轮询：URL + DOM + Cookie
    const pollResult = await new Promise<{ ok: boolean; reason: string }>((resolve, reject) => {
      const start = Date.now();
      const tick = async () => {
        try {
          const r = await detectLoggedIn(c);
          if (r.ok) {
            log(c, `轮询命中: ${r.reason}`);
            clearInterval(timer);
            resolve(r);
            return;
          }
          if (Date.now() - start > 300_000) {
            clearInterval(timer);
            reject(new Error('登录超时（5 分钟）'));
          }
        } catch (e) {
          // detectLoggedIn 内部 catch 了大部分异常
          log(c, `轮询异常: ${(e as Error).message}`);
        }
      };
      const timer = setInterval(tick, 1000); // 1 秒轮询一次（比之前的 500ms 稍微收敛）
      c.closedPromise.then(() => {
        clearInterval(timer);
        reject(new Error('窗口已关闭'));
      });
    });

    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    log(c, `✅ 登录成功: ${pollResult.reason}`);
    return { ok: true, message: `登录成功：${pollResult.reason}`, loggedIn: true, cached: false };
  } catch (e: any) {
    setState(c.accountId, 'error');
    log(c, `❌ 登录失败: ${e?.message}`);
    return { ok: false, message: e?.message ?? '登录超时', loggedIn: false, cached: false };
  }
}
