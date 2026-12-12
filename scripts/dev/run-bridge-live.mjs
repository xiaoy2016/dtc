/** vite SSR 实跑桥脚本（TS 直载，免打包）：node scripts/run-bridge-live.mjs
 *  electron 桩：非 Electron 进程实跑时，secure-store 的顶层命名导入需要占位（env 已供数据目录，不会真调用）。 */
import { createServer } from 'vite';
import { createRequire } from 'node:module';

// 连接层/connection.ts 等模块用裸 require('better-sqlite3')——vite SSR 上下文无 require，注入全局 shim
globalThis.require ??= createRequire(import.meta.url);

const electronStub = {
  name: 'electron-stub',
  enforce: 'pre',
  resolveId(id) {
    if (id === 'electron') return '\0virtual:electron-stub';
  },
  load(id) {
    if (id === '\0virtual:electron-stub') {
      return 'const app = undefined; const safeStorage = undefined; export { app, safeStorage }; export default { app, safeStorage };';
    }
  },
};

const root = '/Users/ttsaite/Desktop/小Y智客';
const vite = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  plugins: [electronStub],
  server: { middlewareMode: true },
  optimizeDeps: { disabled: true },
  ssr: { noExternal: ['electron'] },
});
try {
  const mod = process.argv[2] || '/scripts/bridge-live.ts';
  await vite.ssrLoadModule(mod);
} finally {
  await vite.close().catch(() => {});
}
