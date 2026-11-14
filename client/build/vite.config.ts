import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  // 前端子项目自治：index.html / tsconfig 均在 frontend/ 内
  root: 'frontend',
  plugins: [react(), tailwindcss()],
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
