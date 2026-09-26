/**
 * 内嵌浏览器列（获客执行台 · 常驻）
 *
 * 用 <webview> 把第三方页面嵌进获客执行台右侧固定列：
 *   - 自由浏览：地址栏输入网址直接浏览平台页面
 *   - 快捷入口：抖音/小红书/快手/知乎/贴吧一键直达；重启后自动恢复上次页面
 *   - 打开原帖：LeadCard 等入口调 openUrl() 导航到原帖
 *   - 托管执行：主进程挖掘/互动自动化的 WebContentsView 按本列区域挂载（不弹独立窗口），
 *     面板负责布局并把区域坐标回报给主进程（embedHost.setBounds）
 *
 * 安全模型：仅加载 http/https；无 preload、无 Node 桥接；persist 分区保留平台登录态；
 * UA 去掉 Electron 特征（与主进程 CLEAN_UA 同源），降低平台风控误判。
 *
 * 时序铁律：webview 元素在 dom-ready 之前调用 getURL/loadURL 等内部方法会直接抛错
 * （"must be attached to the DOM and the dom-ready event emitted"）——所有内部方法
 * 调用必须经过 readyRef 守卫；元素（重）挂载时事件监听随之重建。
 */
import { useEffect, useRef, useState, createElement, useCallback } from 'react';
import { ArrowLeft, ArrowRight, RotateCw, ExternalLink, X, MonitorPlay } from 'lucide-react';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';

/** webview 元素所需的最小接口（渲染层无 electron 类型） */
interface WebviewLike extends HTMLElement {
  loadURL(url: string): void;
  goBack(): void;
  goForward(): void;
  reload(): void;
  getURL(): string;
  getTitle(): string;
  /** 客页 webContentsId：B 端自动巡航据此让主进程原地驱动这个页面 */
  getWebContentsId(): number;
}

/** 与主进程 CLEAN_UA 保持一致的干净 UA（渲染层取不到主进程常量） */
const UA_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const UA_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const CLEAN_UA = /Windows/.test(navigator.userAgent) ? UA_WIN : UA_MAC;

const ICON_BTN =
  'flex items-center justify-center h-7 w-7 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors';

/**
 * 渠道快捷入口（与挖掘采集器支持的平台一一对应）：
 * 点击直达平台首页，省去每次手动输入网址；「开始挖掘」只认这五个平台的内容页。
 */
const QUICK_LINKS: Array<{ label: string; url: string }> = [
  { label: '抖音', url: 'https://www.douyin.com/' },
  { label: '小红书', url: 'https://www.xiaohongshu.com/' },
  { label: '快手', url: 'https://www.kuaishou.com/' },
  { label: '知乎', url: 'https://www.zhihu.com/' },
  { label: '贴吧', url: 'https://tieba.baidu.com/' },
];

/** 记住上次浏览的页面：重启后自动恢复，免重复输入 */
const LAST_URL_KEY = 'embed-browser-last-url';

/** 地址栏输入补全协议：无 scheme 时默认按 https 处理 */
function normalizeUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  return t.startsWith('https://') || t.startsWith('http://') ? t : `https://${t}`;
}

/** dom-ready 前后都可能被调的 webview 读方法：失败返回空串而不是抛错 */
function safeGetURL(w: WebviewLike): string {
  try {
    return w.getURL();
  } catch {
    return '';
  }
}

export default function EmbedBrowser() {
  const url = useEmbedBrowser((s) => s.url);
  const panelTitle = useEmbedBrowser((s) => s.title);
  const hosted = useEmbedBrowser((s) => s.hosted);
  const endHosted = useEmbedBrowser((s) => s.endHosted);
  const toggleBrowser = useEmbedBrowser((s) => s.toggleBrowser);
  const webRef = useRef<WebviewLike | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** dom-ready 之后才允许调用 webview 内部方法（getURL/loadURL 等） */
  const readyRef = useRef(false);
  /**
   * webview 挂载代数：某些页面（加载失败/被拦截/渲染进程崩溃）永远不触发 dom-ready，
   * 内部方法从此不可用 → 换 key 重挂元素、以 src 直接加载目标地址兜底。
   */
  const [viewKey, setViewKey] = useState(0);
  /** 记录 webview 实际加载过的地址，避免面板已挂载时重复 loadURL */
  const lastLoaded = useRef<string | null>(url);
  const [curUrl, setCurUrl] = useState(url ?? '');
  const [pageTitle, setPageTitle] = useState('');
  const [loading, setLoading] = useState(false);
  /** 托管模式：主进程回报的执行状态标题（如「抖音 · 公域巡逻 — 加载页面…」） */
  const [hostState, setHostState] = useState('');
  /** 主框架加载失败信息（null = 正常）。此前加载失败是静默白屏：地址栏停在旧页、用户以为"网页打不开" */
  const [loadError, setLoadError] = useState<string | null>(null);

  /** webview 是否已挂载（决定页面区渲染与事件监听绑定时机） */
  const hasWebview = !hosted && Boolean(url);

  // 挂载时恢复上次浏览的页面（无手动地址时），免每次重新输入
  useEffect(() => {
    if (url) return;
    try {
      const saved = localStorage.getItem(LAST_URL_KEY);
      if (saved && (saved.startsWith('https://') || saved.startsWith('http://'))) {
        useEmbedBrowser.getState().openUrl(saved, '浏览器');
      }
    } catch {
      // 本地存储不可用时保持空态占位
    }
    // 仅挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // store 指向新地址 → 让 webview 导航过去（元素首次挂载的加载由 src 属性完成）
  useEffect(() => {
    const w = webRef.current;
    if (!w || !url) return;
    if (lastLoaded.current === url) return;
    // 未 dom-ready（上次页面加载失败/被拦截等）：内部方法不可用，
    // 换 key 重挂元素、以 src=url 加载兜底，绝不让导航静默丢失
    if (!readyRef.current) {
      lastLoaded.current = url;
      setViewKey((k) => k + 1);
      return;
    }
    lastLoaded.current = url;
    // 旧页面标题清零：避免地址已切换、标题仍显示上一页
    setPageTitle('');
    setLoading(true);
    try {
      if (safeGetURL(w) !== url) w.loadURL(url);
    } catch {
      // loadURL 竞态失败（如渲染进程崩溃）→ 重挂元素兜底
      setViewKey((k) => k + 1);
    }
  }, [url, viewKey]);

  // 同步 webview 的导航/标题/加载态到工具栏；元素（重）挂载时重建监听
  useEffect(() => {
    const w = webRef.current;
    // 元素本次未挂载（占位/托管态）：确保就绪标记复位，等下次挂载重走 dom-ready
    if (!w) {
      readyRef.current = false;
      return;
    }
    readyRef.current = false;
    const remember = (u: string) => {
      try {
        localStorage.setItem(LAST_URL_KEY, u);
      } catch {
        // 存储失败不影响浏览
      }
    };
    const onReady = () => {
      readyRef.current = true;
      // 注册客页 webContentsId：B 端自动巡航据此原地驱动这个页面（不重载）
      try {
        useEmbedBrowser.getState().setWebContentsId(w.getWebContentsId());
      } catch {
        // 未就绪忽略，下次 dom-ready 再注册
      }
      const cur = safeGetURL(w);
      if (cur) {
        lastLoaded.current = cur;
        setCurUrl(cur);
        // 同步到 store：总控「开始挖掘」读取当前页作为采集目标
        useEmbedBrowser.getState().syncUrl(cur);
        remember(cur);
      }
      // 就绪前堆积的地址变化：立即补导航（如挂载后立刻点了「打开原帖」）。
      // 同源视为已满足：目标站常 302（douyin.com→/jingxuan 等），若按原始目标
      // 强制回导航，元素重挂后页面会被反复弹回首页——正是"网页不断跳"的来源
      const pending = useEmbedBrowser.getState().url;
      if (pending && pending !== lastLoaded.current) {
        let sameOrigin = false;
        try {
          sameOrigin = new URL(pending).origin === new URL(lastLoaded.current || 'about:blank').origin;
        } catch {
          // URL 解析失败按异源处理
        }
        lastLoaded.current = pending;
        if (!sameOrigin) {
          try {
            w.loadURL(pending);
          } catch {
            // 忽略竞态
          }
        }
      }
    };
    const onNav = () => {
      const u = safeGetURL(w);
      if (!u) return;
      lastLoaded.current = u;
      setCurUrl(u);
      // 同步到 store：总控「开始挖掘」读取当前页作为采集目标
      useEmbedBrowser.getState().syncUrl(u);
      remember(u);
    };
    const onTitle = () => {
      try {
        setPageTitle(w.getTitle());
      } catch {
        // 未就绪忽略
      }
    };
    const onStart = () => {
      setLoadError(null);
      setLoading(true);
    };
    const onStop = () => setLoading(false);
    // 主框架加载失败（DNS/TLS/被拦截等）：此前无监听，失败 = 静默白屏。
    // -3 = ERR_ABORTED（用户发起新导航/页面主动取消），不算失败
    const onFail = (e: unknown) => {
      const ev = e as { isMainFrame?: boolean; errorCode?: number; errorDescription?: string };
      if (ev?.isMainFrame === false || ev?.errorCode === -3) return;
      setLoading(false);
      setLoadError(ev?.errorDescription || `加载失败（错误码 ${ev?.errorCode ?? '未知'}）`);
    };
    // 渲染进程崩溃：内部方法全部失效且 dom-ready 不再来，唯一出路是重挂元素
    const onGone = () => {
      setLoading(false);
      readyRef.current = false;
      useEmbedBrowser.getState().setWebContentsId(null);
      setLoadError('页面渲染进程崩溃，已自动恢复');
      setViewKey((k) => k + 1);
    };
    w.addEventListener('dom-ready', onReady);
    w.addEventListener('did-navigate', onNav);
    w.addEventListener('did-navigate-in-page', onNav);
    w.addEventListener('page-title-updated', onTitle);
    w.addEventListener('did-start-loading', onStart);
    w.addEventListener('did-stop-loading', onStop);
    w.addEventListener('did-fail-load', onFail);
    w.addEventListener('render-process-gone', onGone);
    w.addEventListener('crashed', onGone);
    return () => {
      readyRef.current = false;
      w.removeEventListener('dom-ready', onReady);
      w.removeEventListener('did-navigate', onNav);
      w.removeEventListener('did-navigate-in-page', onNav);
      w.removeEventListener('page-title-updated', onTitle);
      w.removeEventListener('did-start-loading', onStart);
      w.removeEventListener('did-stop-loading', onStop);
      w.removeEventListener('did-fail-load', onFail);
      w.removeEventListener('render-process-gone', onGone);
      w.removeEventListener('crashed', onGone);
    };
    // viewKey 变化 = 元素重挂：监听必须随新元素重建
  }, [hasWebview, viewKey]);

  // 托管模式：把面板区域坐标回报给主进程（挂载/尺寸变化/窗口缩放/页面滚动都要重报）
  const reportBounds = useCallback(() => {
    const el = bodyRef.current;
    if (!el || !bridge.isElectron) return;
    const r = el.getBoundingClientRect();
    void bridge.embedHost.setBounds({
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
  }, []);

  useEffect(() => {
    if (!hosted) return;
    reportBounds();
    const ro = new ResizeObserver(reportBounds);
    if (bodyRef.current) ro.observe(bodyRef.current);
    window.addEventListener('resize', reportBounds);
    // capture=true 覆盖容器内滚动；rAF 节流避免高频重绘
    let raf = 0;
    const throttled = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        reportBounds();
      });
    };
    window.addEventListener('scroll', throttled, true);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', reportBounds);
      window.removeEventListener('scroll', throttled, true);
      if (raf) cancelAnimationFrame(raf);
      // 托管结束 = 关闭执行窗：主进程解除挂载并中止等待（前台可见铁律）
      void bridge.embedHost.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [hosted, reportBounds]);

  // 托管模式：展示主进程执行状态（setState → setTitle → embed-host:state）
  useEffect(() => {
    if (!hosted || !bridge.isElectron) return;
    const off = bridge.on('embed-host:state', (payload) => {
      const p = payload as { title?: string } | null;
      if (p?.title) setHostState(p.title);
    });
    return off;
  }, [hosted]);

  // 执行现场导航回传（embed-host:url）：采集/挖掘浏览过的每一页都同步到浏览器列。
  // 仅托管中接管：执行结束后残留容器视图的后续跳转不得劫持用户的自由浏览。
  // endHosted 会把导航目标对齐到最后执行页，webview 重挂时加载它而非弹回旧站点
  useEffect(() => {
    if (!bridge.isElectron) return;
    const off = bridge.on('embed-host:url', (payload) => {
      if (!useEmbedBrowser.getState().hosted) return;
      const p = payload as { url?: string } | null;
      const u = typeof p?.url === 'string' ? p.url : '';
      // about:blank / 空地址不接管浏览器列
      if (!u.startsWith('https://') && !u.startsWith('http://')) return;
      lastLoaded.current = u;
      setCurUrl(u);
      useEmbedBrowser.getState().syncUrl(u);
      try {
        localStorage.setItem(LAST_URL_KEY, u);
      } catch {
        // 存储失败不影响浏览
      }
    });
    return off;
  }, []);

  /** 导航类按钮统一入口：dom-ready 前不动作，内部方法异常静默（防崩溃） */
  const withWeb = (fn: (w: WebviewLike) => void) => () => {
    const w = webRef.current;
    if (!w || !readyRef.current) return;
    try {
      fn(w);
    } catch {
      // webview 未就绪/竞态销毁，忽略
    }
  };

  const openExternal = async () => {
    const target = curUrl || url;
    if (!target) return;
    try {
      await bridge.shell.openExternal(target);
    } catch {
      // ignore
    }
  };

  const navigateInput = () => {
    const target = normalizeUrl(curUrl);
    if (!target) return;
    setCurUrl(target);
    useEmbedBrowser.getState().openUrl(target);
    withWeb((w) => {
      if (safeGetURL(w) !== target) w.loadURL(target);
    })();
  };

  const heading = hosted ? hostState || panelTitle : pageTitle || panelTitle;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col shadow-sm">
      {/* 工具栏 */}
      <div className="flex items-center gap-1.5 px-3 h-11 border-b border-slate-100 bg-slate-50/80">
        {hosted && <MonitorPlay size={14} className="text-blue-500 shrink-0" />}
        <span className="text-xs font-bold text-slate-600 shrink-0 max-w-56 truncate" title={heading}>
          {heading}
        </span>
        <button
          title="后退"
          className={ICON_BTN}
          disabled={!hasWebview}
          onClick={withWeb((w) => w.goBack())}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          title="前进"
          className={ICON_BTN}
          disabled={!hasWebview}
          onClick={withWeb((w) => w.goForward())}
        >
          <ArrowRight size={14} />
        </button>
        <button
          title="刷新"
          className={ICON_BTN}
          disabled={!hasWebview}
          onClick={withWeb((w) => w.reload())}
        >
          <RotateCw size={13} />
        </button>
        <input
          value={curUrl}
          onChange={(e) => setCurUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') navigateInput();
          }}
          disabled={hosted}
          title={hosted ? '执行进行中，手动导航不可用' : undefined}
          placeholder={hosted ? '自动化执行中…' : '输入网址，回车浏览（如 xiaohongshu.com）'}
          className="flex-1 min-w-0 h-7 px-2.5 rounded-md bg-white border border-slate-200 text-xs text-slate-600 focus:outline-none focus:border-blue-300 disabled:bg-slate-100 disabled:text-slate-400"
        />
        <button
          title="在系统浏览器打开"
          className={ICON_BTN}
          disabled={hosted}
          onClick={() => void openExternal()}
        >
          <ExternalLink size={13} />
        </button>
        <button
          title={hosted ? '中止执行（执行现场将在应用内解除挂载）' : '收起浏览器列'}
          className={ICON_BTN}
          onClick={() => (hosted ? endHosted() : toggleBrowser())}
        >
          <X size={14} />
        </button>
      </div>
      {/* 渠道快捷入口：一键直达平台，省去手动输入网址 */}
      {!hosted && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-slate-100 bg-white flex-wrap">
          <span className="text-[10px] text-slate-400 shrink-0">快捷入口：</span>
          {QUICK_LINKS.map((l) => (
            <button
              key={l.url}
              onClick={() => {
                if (useEmbedBrowser.getState().url === l.url) {
                  // 同址重复点击 = 强制重载（重挂元素，覆盖上次加载失败的场景）
                  lastLoaded.current = null;
                  setViewKey((k) => k + 1);
                  return;
                }
                useEmbedBrowser.getState().openUrl(l.url, l.label);
              }}
              title={l.url}
              className={cn(
                'px-2 py-0.5 rounded-full text-[11px] border transition-all',
                curUrl.startsWith(l.url)
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
              )}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}

      {/* 页面区：托管模式 = 执行现场占位（原生视图按此区域挂载）；否则 = webview / 空态 */}
      <div ref={bodyRef} className="relative h-[calc(100vh-190px)] min-h-[420px] bg-white">
        {hosted ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 bg-slate-50 text-slate-300">
            <MonitorPlay size={40} />
            <span className="text-xs">挖掘/互动执行现场显示在此区域</span>
          </div>
        ) : url ? (
          createElement('webview', {
            key: viewKey,
            ref: webRef,
            src: url,
            partition: 'persist:embed-browser',
            useragent: CLEAN_UA,
            className: 'w-full h-full',
          })
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 bg-slate-50/60 text-slate-300">
            <MonitorPlay size={40} />
            <span className="text-xs">点上方快捷入口或输入网址浏览平台页面，也可点线索卡片「打开原帖」</span>
          </div>
        )}
        {loading && <div className="absolute inset-x-0 top-0 h-0.5 bg-blue-500 animate-pulse" />}
        {/* 加载失败提示（可重试）：不再让失败静默成白屏 */}
        {loadError && !hosted && (
          <div className="absolute inset-x-2 top-2 z-10 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 shadow-sm">
            <span className="flex-1 truncate" title={loadError}>
              页面加载失败：{loadError}
            </span>
            <button
              className="shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-amber-700 hover:border-amber-400"
              onClick={() => {
                setLoadError(null);
                lastLoaded.current = null;
                setViewKey((k) => k + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
