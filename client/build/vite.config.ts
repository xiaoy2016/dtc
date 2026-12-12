import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { RENDERER_CSP_POLICY } from '../shared/security/csp';

/**
 * 生产构建向 index.html 注入 CSP meta（file:// 无响应头可拦，meta 是唯一入口）。
 * dev 不注入：HMR 需要 inline script / ws，meta 会破坏热更新。
 * 策略单一来源：client/shared/csp.ts（与主进程 security.ts 同源，改一处必查另一处）。
 */
function injectCspMeta(): Plugin {
  return {
    name: 'zhike:inject-csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${RENDERER_CSP_POLICY}">`,
      );
    },
  };
}

export default defineConfig({
  // 前端子项目自治：index.html / tsconfig 均在 frontend/ 内
  root: 'frontend',
  plugins: [react(), tailwindcss(), injectCspMeta()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '../../frontend'),
    },
  },
  // Electron 以 file:// 加载本地产物，资源路径必须相对
  base: './',
  server: {
    // 主进程 dev 模式固定连 127.0.0.1:5199，见 client/main.ts
    host: '127.0.0.1',
    port: 5199,
    strictPort: true,
    hmr: process.env.DISABLE_HMR !== 'true',
  },
  build: {
    // 相对 vite root（frontend/）
    outDir: '../output/frontend-dist',
    emptyOutDir: true,
  },
});
