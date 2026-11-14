/**
 * 微信视频号 —— 扫码登录
 *
 * 真实链路（Electron 窗口观察）：
 *   1. loadURL /platform/login → 302 到 /login.html
 *   2. login.html 渲染二维码（如果显示"加载失败"需点重试）
 *   3. 用户扫码 → 微信手机端确认
 *   4. 成功后 URL 跳转到 /platform/assistant 或其他后台页（SPA 或真实 navigate 都可能）
 *
 * 登录成功判据：
 *   A. URL 命中后台（/platform/ 且不含 login）→ 已登录
 *   B. URL 停在登录页时（扫码成功后 SPA 切换视图、URL 可能不变）：
 *      「后台元素已渲染 且 二维码已消失」→ 已登录。
 *      登录页营销面板（sidebar/数据中心文案）不会误判 B——它必然同时渲染着二维码；
 *      二维码消失 + 后台元素出现只可能发生在扫码成功之后。
 *   Cookie 永不参与判定；失效 Cookie 在复用未命中/登录失败时清理（CH-09）。
 */
import type { BrowserContainer } from './container';
import { waitUrl, setState, sleepWaitUrl, runJs, clearSessionCookies } from './container';

export const LOGIN_URL = 'https://channels.weixin.qq.com/platform/login';

function log(c: BrowserContainer, msg: string) {
  console.log(`[wechat-channels] ${c.accountName}(${c.accountId.slice(-4)}) ${msg}`);
}

/** 判定是否已登录（URL 命中后台；或后台元素出现且二维码消失——扫码后 SPA 切视图 URL 不变的情形） */
async function detectLoggedIn(c: BrowserContainer): Promise<{ ok: boolean; reason: string }> {
  const url = c.win.webContents.getURL();

  // 规则 A：URL 命中后台路径（兼容裸 /platform 与 /platform/xxx，排除 login）
  if (!/login/i.test(url) && /\/platform(\/|$)/.test(url)) {
    return { ok: true, reason: `URL 命中后台: ${url}` };
  }

  // 规则 B（严格版）：后台元素已渲染 且 二维码已消失。
  // 登录页自带"数据中心/作品发布/助手"营销文案与 sidebar 布局，曾两次造成
  // DOM/Cookie 误判（CH-09）；但登录页必然同时渲染二维码，因此
  // "二维码消失 + 后台元素出现"只可能发生在扫码成功之后，不会误判。
  try {
    const dom = await c.win.webContents.executeJavaScript(`
      (() => {
        const backend = document.querySelector(
          '.platform-container, [class*="platform-left"], [class*="header-user"], [class*="workbench"], [class*="sidebar"]'
        );
        const qr = document.querySelector(
          '.login-qrcode-wrap, .qrcode-wrap, [class*="qrcode"], [class*="QRCode"]'
        );
        return { hasBackend: !!backend, hasQr: !!qr };
      })()
    `);
    if (dom?.hasBackend && !dom?.hasQr) {
      return { ok: true, reason: '后台元素已出现且二维码消失' };
    }
  } catch (e) {
    log(c, `DOM 检测失败: ${(e as Error).message}`);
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

  // 复用检测：仅 URL / DOM 命中（页面确实跳到了后台）才可免扫码
  const cached = await detectLoggedIn(c);
  if (cached.ok) {
    log(c, `登录态复用成功: ${cached.reason}`);
    setState(c.accountId, 'done');
    try { c.win.hide(); } catch {}
    return { ok: true, message: `登录态仍有效：${cached.reason}`, loggedIn: true, cached: true };
  }
  log(c, `复用未命中: ${cached.reason}`);
  // 页面仍停留在登录页 → 必定未登录；清空历史残留 Cookie，防止误导后续轮询
  await clearSessionCookies(c);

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
    // 轮询：URL / DOM 判定（cookie 不参与判定）
    const pollResult = await new Promise<{ ok: boolean; reason: string }>((resolve, reject) => {
      const start = Date.now();
      let polls = 0;
      const tick = async () => {
        try {
          polls++;
          // 每 10 秒记录一次现场，便于诊断扫码后页面的真实行为
          if (polls % 10 === 0) {
            log(c, `轮询中… url=${c.win.webContents.getURL()}`);
          }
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
    // 失败 = 未登录：清理本次尝试残留的 Cookie
    await clearSessionCookies(c);
    return { ok: false, message: e?.message ?? '登录超时', loggedIn: false, cached: false };
  }
}
