/**
 * 渲染层安全基线（12 模块架构 · 模块 9 安全管理）。
 *
 * 三道闸：
 *   1. CSP 头：http(s) 响应统一注入（file:// 产物由 vite 构建期注入 meta，见 vite.config.ts）；
 *   2. 权限拦截：未显式放行的 web 权限请求（摄像头/定位/剪贴板读等）一律拒绝；
 *   3. 外链兜底已由 window.ts 的 setWindowOpenHandler 承担（deny + 系统浏览器）。
 *
 * 边界说明：内嵌 MCP / 浏览器桥是 127.0.0.1 本机服务，connect-src 放行本机回环。
 */
import { app, session } from 'electron';
import { ALLOWED_PERMISSIONS, RENDERER_CSP_POLICY } from '../shared/security/csp';

/** 生产态 CSP（单一来源见 shared/csp.ts；file:// 由构建期 meta 承担） */
const CSP_POLICY = RENDERER_CSP_POLICY;

/** 注册安全基线；在 app.whenReady 内、创建窗口前调用一次 */
export function registerSecurityBaseline(): void {
  /* ---------- CSP（http/https 响应注入；file:// 由构建期 meta 承担） ----------
   * dev 不注入：响应头 script-src 'self' 会拦截 vite 内联 react-refresh 脚本，
   * 导致渲染层抛 "can't detect preamble" 白屏（与 shared/csp.ts 注释对齐）。 */
  const isDev = process.env.NODE_ENV === 'development';
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isDev && details.url.startsWith('http')) {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP_POLICY] } });
    } else {
      callback({});
    }
  });

  /* ---------- web 权限请求：默认拒绝（白名单见 shared/csp.ts） ---------- */
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.includes(permission));
  });

  /* ---------- 防御性：拦截渲染层导航到任意外部页面（单窗口本地应用） ---------- */
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (event, url) => {
      const isLocal = url.startsWith('file://')
        || url.startsWith('http://127.0.0.1:5199'); // dev 前端服务
      if (!isLocal) event.preventDefault();
    });
  });
}
