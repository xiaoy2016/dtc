import { BrowserWindow, session, screen } from 'electron';
import { CLEAN_UA, ANTI_DETECT_JS } from './shared';

export type ContainerState = 'idle' | 'navigating' | 'waiting-human' | 'verifying' | 'done' | 'error';

export interface BrowserContainer {
  win: BrowserWindow;
  partition: string;
  accountId: string;
  accountName: string;
  platform: string;
  state: ContainerState;
  url: string;
  /** 窗口关闭时 resolve 这个 promise */
  closedPromise: Promise<void>;
  /** 主动取消 token */
  cancel: () => void;
}

const containers = new Map<string, BrowserContainer>();

const platformLabel: Record<string, string> = {
  OfficialAccount: '微信公众号',
  WeChatChannels: '微信视频号',
  TikTok: '抖音',
  Kuaishou: '快手',
  RedNote: '小红书',
};

const stateMap: Record<ContainerState, string> = {
  idle: '待登录',
  navigating: '加载页面…',
  'waiting-human': '等待扫码',
  verifying: '验证中…',
  done: '✅ 已登录',
  error: '❌ 出错了',
};

export function listContainers(): BrowserContainer[] {
  return [...containers.values()].filter((c) => !c.win.isDestroyed());
}

export function getOrCreateContainer(
  accountId: string,
  accountName: string,
  platform: string
): BrowserContainer {
  let existing = containers.get(accountId);
  if (existing && !existing.win.isDestroyed()) {
    existing.win.show();
    existing.win.focus();
    return existing;
  }

  const partition = `persist:channel-${accountId}`;
  let onClosed!: () => void;
  const closedPromise = new Promise<void>((res) => { onClosed = res; });

  const ses = session.fromPartition(partition, { cache: true });
  ses.setUserAgent(CLEAN_UA);

  const win = new BrowserWindow({
    width: 1280, height: 860,
    minWidth: 900, minHeight: 700,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      session: ses,
      contextIsolation: true, nodeIntegration: false, sandbox: false, partition,
    },
  });

  // 每页加载完成后注入反自动化 patch（清 webdriver / plugins / languages 等特征）
  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(ANTI_DETECT_JS).catch(() => {});
  });

  // 用户点关闭按钮 → 先 resolve closedPromise（让所有等待立即收到信号）→ 再 hide
  win.on('close', (e) => {
    try { onClosed(); } catch {}
    if (!win.isDestroyed()) { e.preventDefault(); win.hide(); }
  });

  win.on('closed', () => { containers.delete(accountId); });

  const cancel = () => {
    try { onClosed(); } catch {}
    try { win.destroy(); } catch {}
  };

  const c: BrowserContainer = {
    win, partition, accountId, accountName, platform,
    state: 'idle', url: '', closedPromise, cancel,
  };
  containers.set(accountId, c);
  updateTitle(c);

  setTimeout(() => {
    if (!win.isDestroyed()) {
      const { workArea } = screen.getPrimaryDisplay();
      win.setBounds({
        x: workArea.x + 40, y: workArea.y + 20,
        width: Math.min(1280, workArea.width - 80),
        height: Math.min(860, workArea.height - 60),
      });
      win.show();
    }
  }, 100);

  win.webContents.on('did-navigate', (_e: any, url: string) => {
    c.url = url; updateTitle(c);
  });

  return c;
}

function updateTitle(c: BrowserContainer) {
  c.win.setTitle(`${platformLabel[c.platform] ?? c.platform} · ${c.accountName} — ${stateMap[c.state]}`);
}

export function setState(accountId: string, state: ContainerState) {
  const c = containers.get(accountId);
  if (c) { c.state = state; updateTitle(c); }
}

export function autoHideOnSuccess(accountId: string) {
  const c = containers.get(accountId);
  if (c && !c.win.isDestroyed()) {
    // 立即隐藏——登录成功后不需要再看窗口了
    c.win.hide();
  }
}

export function destroyContainer(accountId: string) {
  const c = containers.get(accountId);
  if (c) c.cancel();
}

/* ---------- 带取消能力的等待工具 ---------- */

function waitSignal(c: BrowserContainer): Promise<never> {
  return new Promise((_res, rej) => {
    c.closedPromise.then(() => rej(new Error('窗口已关闭')));
  });
}

export function waitUrl(c: BrowserContainer, pattern: string, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = setInterval(() => {
      if (c.win.isDestroyed()) {
        clearInterval(tick); reject(new Error('窗口已关闭')); return;
      }
      const url = c.win.webContents.getURL();
      if (url.includes(pattern)) {
        clearInterval(tick); resolve(url);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(tick); reject(new Error(`等 URL 含 "${pattern}" 超时（${timeoutMs}ms）`));
      }
    }, 300);

    waitSignal(c).catch(() => { clearInterval(tick); reject(new Error('窗口已关闭')); });
  });
}

export async function runJs(c: BrowserContainer, code: string): Promise<any> {
  try {
    const result = await Promise.race([
      c.win.webContents.executeJavaScript(code),
      waitSignal(c),
    ]);
    return result;
  } catch (e: any) {
    if (e?.message === '窗口已关闭') throw e;
    throw new Error(`CDP JS 执行失败: ${e?.message ?? String(e)}`);
  }
}

export function sleepWaitUrl(c: BrowserContainer, waitMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(c.win.webContents.getURL()), waitMs);
    waitSignal(c).catch(() => { clearTimeout(timer); reject(new Error('窗口已关闭')); });
  });
}
