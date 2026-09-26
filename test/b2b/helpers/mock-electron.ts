/**
 * electron 模块统一 mock（T-00-017/019 前置）。
 *
 * 用法：测试文件**第一行** import 本模块（side-effect 注册 vi.mock('electron')）。
 * b2b.ts 依赖链：b2b.ts → container.ts(electron) / secure-store.ts(app,safeStorage)
 *                 → sqlite.ts(app)；llm.ts 纯净（type-only）。
 * sqlite 的 getDb() 懒加载且自建目录，mock 的 app.getPath 返回临时目录即可。
 */
import { vi } from 'vitest';

vi.mock('electron', async () => {
  const path = await import('node:path');
  const fs = await import('node:fs');
  const os = await import('node:os');

  // 每个测试文件模块实例独立目录：vitest 多文件共享进程池，若共用同一 DB
  // 会出现跨文件状态泄漏（WP-02 实测踩坑）。目录名带随机段保证隔离。
  const userDataDir = path.join(os.tmpdir(), `zhike-v3-test-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  return {
    app: {
      getPath: (_name: string) => userDataDir,
      getName: () => 'zhike-dtc',
      getVersion: () => '0.0.0-test',
      whenReady: async () => true,
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(`enc:${plain}`, 'utf8'),
      decryptString: (buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''),
    },
    webContents: {
      fromId: () => null,
      getAllWebContents: () => [],
    },
    BrowserWindow: class { webContents = { send() {} }; isDestroyed() { return false; } },
    WebContentsView: class { webContents = { loadURL: async () => {}, getURL: () => '' }; setBounds() {} setBackgroundColor() {} },
    session: {
      fromPartition: () => ({ setUserAgent() {}, clearStorageData: async () => {} }),
    },
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }),
    },
    ipcMain: { handle: () => {}, on: () => {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
    },
  };
});
