import {
  BrowserWindow, WebContentsView, session, screen,
  type Rectangle, type WebContents,
} from 'electron';
import { CLEAN_UA, ANTI_DETECT_JS } from './shared';

export type ContainerState = 'idle' | 'navigating' | 'waiting-human' | 'verifying' | 'done' | 'error';

/**
 * 容器宿主最小接口 —— 两种模式共用：
 *   窗口模式：独立 BrowserWindow（渠道扫码登录等）
 *   内嵌模式：挂载到主窗口的 WebContentsView（获客挖掘/互动执行现场，不弹窗）
 * BrowserWindow 天然满足该结构，mining/publish 各调用方零改动。
 */
export interface ContainerHost {
  readonly webContents: WebContents;
  loadURL(url: string): Promise<void>;
  show(): void;
  hide(): void;
  focus(): void;
  isVisible(): boolean;
  isMinimized(): boolean;
  isDestroyed(): boolean;
  setTitle(title: string): void;
}

export interface BrowserContainer {
  win: ContainerHost;
  /** 内嵌模式（挂主窗口，不弹独立窗） */
  embedded: boolean;
  /** 内嵌模式持有的视图；窗口模式为 null */
  view: WebContentsView | null;
  /** 内嵌模式：视图当前是否挂在主窗口上 */
  attached: boolean;
  /** 内嵌模式：用户关闭执行现场时先于 closedPromise 触发的回调（由创建处注入） */
  onClosedUser?: () => void;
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

/* ---------- 内嵌模式：主窗宿主与区域管理 ---------- */

let hostWinGetter: () => BrowserWindow | null = () => null;

/** 注入主窗引用（main.ts createWindow 时调用）——内嵌视图挂载目标 + 渲染层事件通道 */
export function setContainerHost(getter: () => BrowserWindow | null): void {
  hostWinGetter = getter;
}

/** 渲染层上报的执行现场区域（视口坐标 == 主窗内容区坐标）；null = 尚未上报 */
let embedBounds: Rectangle | null = null;

function emitHost(channel: string, payload?: unknown): void {
  const host = hostWinGetter();
  try {
    if (host && !host.isDestroyed()) host.webContents.send(channel, payload);
  } catch {
    // 主窗可能正在销毁，通知失败不影响主流程
  }
}

function containerTitle(c: BrowserContainer): string {
  return `${platformLabel[c.platform] ?? c.platform} · ${c.accountName} — ${stateMap[c.state]}`;
}

/** 内嵌视图挂到主窗（show 语义）；区域取渲染层上报值，未上报时保持默认挂载区域 */
function attachEmbedded(c: BrowserContainer): void {
  if (!c.view) return;
  const host = hostWinGetter();
  if (!host || host.isDestroyed()) return;
  if (!c.attached) {
    host.contentView.addChildView(c.view);
    c.attached = true;
    if (!embedBounds) {
      // 渲染层尚未回报区域：先按窗口下半区兜底（避开顶部标题栏/红绿灯），回报后立即纠正
      const [w, h] = host.getContentSize();
      embedBounds = { x: 0, y: Math.round(h * 0.45), width: w, height: Math.round(h * 0.55) };
    }
    c.view.setBounds(embedBounds);
    console.log(`[embed] 执行现场已内嵌挂载: ${c.accountName}(${c.accountId.slice(-4)}) 区域=${JSON.stringify(embedBounds)}`);
  }
  emitHost('embed-host:attach', { accountId: c.accountId, title: containerTitle(c) });
}

/** 内嵌视图从主窗摘除；userClosed = 用户关闭执行现场，需中止所有等待（前台可见铁律） */
function detachEmbedded(c: BrowserContainer, userClosed = false): void {
  if (!c.view) return;
  const host = hostWinGetter();
  try {
    if (host && !host.isDestroyed() && c.attached) host.contentView.removeChildView(c.view);
  } catch {
    // 宿主销毁中，忽略
  }
  c.attached = false;
  if (userClosed) {
    try { c.onClosedUser?.(); } catch {}
    emitHost('embed-host:detach', { accountId: c.accountId });
  }
}

/** 渲染层上报执行现场区域；宽/高为 0 = 面板被关闭，按「用户关闭执行窗」处理（中止等待/巡航） */
export function setEmbeddedBounds(rect: Rectangle): void {
  const host = hostWinGetter();
  if (!host || host.isDestroyed()) return;
  if (!rect.width || !rect.height) {
    console.log('[embed] 渲染层关闭执行现场，解除全部内嵌挂载');
    // 必须重置缓存区域：残留 {0,0,0,0} 会让下一次 attachEmbedded 以 0×0 挂载——
    // 视图不可见但 isVisible()=true，挖掘会"盲跑"（前台可见铁律失效、截图全黑）
    embedBounds = null;
    containers.forEach((c) => {
      if (c.embedded && c.attached) detachEmbedded(c, true);
    });
    return;
  }
  embedBounds = rect;
  containers.forEach((c) => {
    if (c.embedded && c.attached && c.view) {
      try { c.view.setBounds(rect); } catch {}
    }
  });
}

/** 内嵌模式宿主包装：show/hide = 挂载/摘除视图；可见性 = 已挂载且主窗存活 */
function createEmbeddedHost(c: BrowserContainer): ContainerHost {
  const wc = c.view!.webContents;
  return {
    webContents: wc,
    loadURL: (url) => wc.loadURL(url),
    show: () => attachEmbedded(c),
    hide: () => {
      detachEmbedded(c);
      emitHost('embed-host:detach', { accountId: c.accountId });
    },
    focus: () => {
      try { hostWinGetter()?.focus(); } catch {}
    },
    isVisible: () => {
      const host = hostWinGetter();
      return c.attached && Boolean(host && !host.isDestroyed());
    },
    isMinimized: () => {
      const host = hostWinGetter();
      return host ? host.isMinimized() : false;
    },
    isDestroyed: () => wc.isDestroyed(),
    setTitle: (title) => emitHost('embed-host:state', { accountId: c.accountId, title }),
  };
}

export function listContainers(): BrowserContainer[] {
  return [...containers.values()].filter((c) => !c.win.isDestroyed());
}

export function getOrCreateContainer(
  accountId: string,
  accountName: string,
  platform: string,
  /**
   * OP-26 会话监控：hidden = 隐形探测窗口（不弹到前台，用于登录态检测/数据巡检）
   * embedded = 内嵌主窗口（获客挖掘/互动执行现场，不弹独立窗口）
   * partition = 会话分区覆盖（挖掘/互动与浏览器列共享 persist:embed-browser 登录态）
   */
  opts: { hidden?: boolean; embedded?: boolean; partition?: string } = {}
): BrowserContainer {
  let existing = containers.get(accountId);
  if (existing && !existing.win.isDestroyed()) {
    if (!opts.hidden) {
      existing.win.show();
      existing.win.focus();
    }
    return existing;
  }

  const partition = opts.partition ?? `persist:channel-${accountId}`;
  let onClosed!: () => void;
  const closedPromise = new Promise<void>((res) => { onClosed = res; });

  const ses = session.fromPartition(partition, { cache: true });
  ses.setUserAgent(CLEAN_UA);
  // 代理容错：代理软件未运行时该会话降级直连（渲染层 webview 与本容器共用 partition）
  void import('../../proxy-fallback').then(({ applyProxyFallback }) => applyProxyFallback(ses));

  /* ---------- 内嵌模式：WebContentsView 挂主窗口，不创建独立窗口 ---------- */
  if (opts.embedded) {
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        partition,
      },
    });
    view.setBackgroundColor('#ffffff');

    // 与窗口模式一致：每页加载完成后注入反自动化 patch + 记录当前 URL
    view.webContents.on('did-finish-load', () => {
      view.webContents.executeJavaScript(ANTI_DETECT_JS).catch(() => {});
      // 页面标题回传：执行现场面板标题跟随当前页面（b2b 采集不主动 setTitle，靠这里展示进度页）
      try {
        emitHost('embed-host:state', { accountId: c.accountId, title: view.webContents.getTitle() });
      } catch {}
    });
    // 导航回传：执行现场的每一次跳转同步给渲染层浏览器列。
    // 否则执行结束后浏览器列会弹回采集前的旧页面（表现为"一直显示上次的站点"）
    view.webContents.on('did-navigate', (_e: any, url: string) => {
      c.url = url;
      emitHost('embed-host:url', { accountId: c.accountId, url });
    });
    view.webContents.on('did-navigate-in-page', (_e: any, url: string) => {
      c.url = url;
      emitHost('embed-host:url', { accountId: c.accountId, url });
    });

    const c: BrowserContainer = {
      win: null as unknown as ContainerHost,
      embedded: true,
      view,
      attached: false,
      partition, accountId, accountName, platform,
      state: 'idle', url: '', closedPromise,
      cancel: () => {},
    };
    c.win = createEmbeddedHost(c);
    // 用户关闭执行现场（面板收起）→ 立即中止所有等待（waitSignal 抛「窗口已关闭」）
    c.onClosedUser = onClosed;
    c.cancel = () => {
      detachEmbedded(c);
      emitHost('embed-host:detach', { accountId: c.accountId });
      try { onClosed(); } catch {}
      try { view.webContents.close(); } catch {}
      containers.delete(accountId);
    };

    containers.set(accountId, c);
    // 立即挂载（渲染层收到 attach 事件后打开执行现场面板并回报精确区域）
    if (!opts.hidden) c.win.show();
    return c;
  }

  const win = new BrowserWindow({
    width: 1280, height: 860,
    minWidth: 900, minHeight: 700,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    show: false,
    title: '扫码登录（完成后可直接关闭本窗口回到主界面）',
    webPreferences: {
      session: ses,
      contextIsolation: true, nodeIntegration: false, sandbox: false, partition,
    },
  });
  // 关联主窗口（T-FIX-005）：同应用分组，登录窗遮挡时可从主窗唤起
  const parentWin = hostWinGetter();
  if (parentWin && !parentWin.isDestroyed()) {
    try { win.setParentWindow(parentWin); } catch {}
  }

  // 每页加载完成后注入反自动化 patch（清 webdriver / plugins / languages 等特征）
  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(ANTI_DETECT_JS).catch(() => {});
  });

  // 用户点关闭按钮 → 先 resolve closedPromise（让所有等待立即收到信号）→ 再 hide，并把焦点归还主窗
  win.on('close', (e) => {
    try { onClosed(); } catch {}
    if (!win.isDestroyed()) { e.preventDefault(); win.hide(); }
    const parentWin = hostWinGetter();
    if (parentWin && !parentWin.isDestroyed()) {
      parentWin.show();
      parentWin.focus();
    }
  });

  win.on('closed', () => { containers.delete(accountId); });

  const cancel = () => {
    try { onClosed(); } catch {}
    try { win.destroy(); } catch {}
  };

  const c: BrowserContainer = {
    win, embedded: false, view: null, attached: false,
    partition, accountId, accountName, platform,
    state: 'idle', url: '', closedPromise, cancel,
  };
  containers.set(accountId, c);
  updateTitle(c);

  setTimeout(() => {
    if (!win.isDestroyed() && !opts.hidden) {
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

/** 清空该容器 session 的全部 Cookie —— 判定未登录/复用未命中时清理历史残留（CH-09） */
export async function clearSessionCookies(c: BrowserContainer) {
  try {
    await c.win.webContents.session.clearStorageData({ storages: ['cookies'] });
    console.log(`[container] ${c.accountName}(${c.accountId.slice(-4)}) 已清空残留 Cookie`);
  } catch (e) {
    console.warn(`[container] 清理 Cookie 失败: ${(e as Error).message}`);
  }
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
