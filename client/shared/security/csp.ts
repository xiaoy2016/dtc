/**
 * 渲染层 CSP 策略（单一来源）——两处消费：
 *   1. client/core/security.ts：http(s) 响应头注入（dev 前端服务）；
 *   2. client/build/vite.config.ts：生产构建向 index.html 注入 meta
 *      （file:// 无响应头可拦，meta 是唯一入口；dev 不注入避免破坏 HMR）。
 * 本文件必须保持零依赖（纯常量），两侧（node / electron 主进程）都能安全加载。
 */

/** 允许渲染层请求的 web 权限（当前为空集：通知走主进程 Notification，不经 web 权限） */
export const ALLOWED_PERMISSIONS: readonly string[] = [];

/** 生产态 CSP：self = file:// 产物；connect 放行本机回环（MCP HTTP + 浏览器桥 WS） */
export const RENDERER_CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');
