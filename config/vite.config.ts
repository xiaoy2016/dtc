import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '../frontend'),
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
    outDir: 'out/renderer', // 相对 vite root（项目根）
    emptyOutDir: true,
  },
});
