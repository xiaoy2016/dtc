/**
 * 浏览器控制模块 —— 标准会话实现
 *
 * 包装 publish/browser/container 的容器（窗口/内嵌两种模式）与等待原语，
 * 对上提供 BrowserControlSession 标准接口：内容获取 + 操作。
 * 不改既有调用方（mining/cruise、publish adapters 继续直用容器）。
 */
import type { BrowserContainer } from '../publish/browser/container';
import { getOrCreateContainer, waitUrl, runJs } from '../publish/browser/container';
import type {
  BrowserControlInfo,
  BrowserControlMode,
  BrowserControlSession,
  BrowserScrollInfo,
  BrowserPageContent,
  ContentOptions,
} from './types';

const DEFAULT_TEXT_LIMIT = 8000;
const SCREENSHOT_MAX_WIDTH = 1280;

function isHttpUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}

/** 提取页面标题 + 可见文本 + 视口信息（页内执行，返回 JSON 可序列化对象） */
const PAGE_INFO_SCRIPT = `(() => ({
  title: document.title || '',
  text: (document.body && document.body.innerText) || '',
  w: window.innerWidth,
  h: window.innerHeight,
  y: window.scrollY,
  sh: document.documentElement ? document.documentElement.scrollHeight : 0,
}))()`;

/** 创建（或复用）一个标准浏览器控制会话 */
export function createSession(opts: {
  id: string;
  mode?: BrowserControlMode;
  accountName?: string;
  platform?: string;
  /** 打开后立即导航的目标 URL */
  navigateTo?: string;
}): BrowserControlSession {
  const { id } = opts;
  const mode: BrowserControlMode = opts.mode ?? 'embedded';

  // 复用既有容器体系：与会话分区/内嵌挂载/反自动化 patch 全部继承
  const container: BrowserContainer = getOrCreateContainer(
    id,
    opts.accountName ?? '浏览器控制',
    opts.platform ?? 'Generic',
    { embedded: mode === 'embedded' }
  );

  const session: BrowserControlSession = {
    id,
    mode,

    getUrl(): string {
      try {
        if (container.win.isDestroyed()) return '';
        return container.win.webContents.getURL();
      } catch {
        return '';
      }
    },

    isAlive(): boolean {
      try {
        return !container.win.isDestroyed();
      } catch {
        return false;
      }
    },

    async navigate(url: string, navOpts?: { settleMs?: number }): Promise<void> {
      if (!isHttpUrl(url)) throw new Error(`仅允许 http/https 导航: ${url.slice(0, 80)}`);
      await container.win.loadURL(url);
      const settle = navOpts?.settleMs;
      if (settle && settle > 0) {
        await new Promise((r) => setTimeout(r, settle));
      }
    },

    async getContent(contentOpts?: ContentOptions): Promise<BrowserPageContent> {
      const limit = Math.max(200, contentOpts?.textLimit ?? DEFAULT_TEXT_LIMIT);
      const raw = (await runJs(container, PAGE_INFO_SCRIPT)) as {
        title?: unknown;
        text?: unknown;
        w?: unknown;
        h?: unknown;
        y?: unknown;
        sh?: unknown;
      } | null;

      const fullText = typeof raw?.text === 'string' ? raw.text : '';
      const content: BrowserPageContent = {
        url: session.getUrl(),
        title: typeof raw?.title === 'string' ? raw.title : '',
        text: fullText.slice(0, limit),
        textLength: fullText.length,
        viewport: {
          width: Number(raw?.w) || 0,
          height: Number(raw?.h) || 0,
          scrollY: Number(raw?.y) || 0,
          scrollHeight: Number(raw?.sh) || 0,
        },
        capturedAt: new Date().toISOString(),
      };
      if (contentOpts?.screenshot) {
        content.screenshotBase64 = await session.screenshot();
      }
      return content;
    },

    async screenshot(): Promise<string> {
      const image = await container.win.webContents.capturePage();
      const resized = image.getSize().width > SCREENSHOT_MAX_WIDTH
        ? image.resize({ width: SCREENSHOT_MAX_WIDTH })
        : image;
      return resized.toJPEG(80).toString('base64');
    },

    async executeJs<T = unknown>(code: string): Promise<T> {
      return (await runJs(container, code)) as T;
    },

    async scrollBy(px: number): Promise<BrowserScrollInfo> {
      const r = (await runJs(
        container,
        `(() => { window.scrollBy(0, ${Math.round(px)}); return { y: window.scrollY, sh: document.documentElement.scrollHeight }; })()`
      )) as { y?: unknown; sh?: unknown } | null;
      const scrollY = Number(r?.y) || 0;
      const scrollHeight = Number(r?.sh) || 0;
      return { scrollY, scrollHeight, atBottom: scrollHeight > 0 && scrollY + 4 >= scrollHeight };
    },

    async click(selector: string, clickOpts?: { timeoutMs?: number }): Promise<boolean> {
      const timeoutMs = clickOpts?.timeoutMs ?? 5000;
      const deadline = Date.now() + timeoutMs;
      const script = `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
        el.click();
        return true;
      })()`;
      for (;;) {
        let hit = false;
        try {
          hit = (await runJs(container, script)) === true;
        } catch {
          // 页面跳转瞬间执行会失败，按未命中继续重试到超时
        }
        if (hit) return true;
        if (Date.now() > deadline) return false;
        await new Promise((r) => setTimeout(r, 300));
      }
    },

    async waitUrl(pattern: string, timeoutMs?: number): Promise<string> {
      return waitUrl(container, pattern, timeoutMs ?? 60_000);
    },

    async back(): Promise<void> {
      const wc = container.win.webContents;
      if (wc.navigationHistory.canGoBack()) wc.goBack();
    },

    close(): void {
      // embedded 模式 cancel 会摘除视图 + 关 webContents + 注销容器
      try { container.cancel(); } catch {}
    },
  };

  if (opts.navigateTo) void session.navigate(opts.navigateTo).catch(() => {});
  return session;
}

/** 会话元信息（IPC 传输用） */
export function sessionInfo(s: BrowserControlSession): BrowserControlInfo {
  return { id: s.id, mode: s.mode, url: s.getUrl() };
}
