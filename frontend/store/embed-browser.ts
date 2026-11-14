/**
 * 内嵌浏览器面板状态 —— 获客执行台右侧常驻浏览器列
 *
 * 三种用途共用一个面板：
 *   自由浏览：面板常驻，地址栏输入网址即可浏览平台页面
 *   打开原帖：LeadCard「打开原帖」调 openUrl()，浏览器列导航到原帖
 *   托管执行：主进程挖掘/互动自动化的内嵌执行视图（embed-host:attach 事件触发 openHosted），
 *            面板区域坐标回报给主进程（embedHost.setBounds），执行页显示在同一列
 * 仅允许 http/https（与主进程 inapp-browser 同一套安全约束）。
 */
import { create } from 'zustand';

interface EmbedBrowserState {
  /** 浏览器列是否显示（常驻，默认开） */
  open: boolean;
  /** 导航目标（webview src 挂载源）；null = 显示占位提示。仅用户主动导航/托管对齐时更新 */
  url: string | null;
  /** 引擎直驱中（B2B 自主浏览）：导航权归引擎，onReady 补导航跳过（防导航竞争） */
  engineDriven: boolean;
  setEngineDriven: (v: boolean) => void;
  /** webview 实际所在页（did-navigate 回传）。与 url 分离：重定向不再回写 src 造成重载死循环 */
  pageUrl: string | null;
  /** 当前 webview 的 webContentsId（B 端巡航据此原地驱动这个页面，不重载） */
  webContentsId: number | null;
  setWebContentsId: (id: number | null) => void;
  /** 面板标题（通常为渠道/平台名，页面 title 就绪后被覆盖） */
  title: string;
  /** 托管模式：面板区域被主进程自动化执行视图占用 */
  hosted: boolean;
  openUrl: (url: string, title?: string) => void;
  /** webview 实际导航后同步当前地址（只写 pageUrl，供「开始挖掘」读取当前页） */
  syncUrl: (url: string) => void;
  /** 引擎直驱 guest 导航后：store.url 跟随实际页（防组件重挂时 src 弹回旧页，用户决策 2026-09-28） */
  adoptUrl: (url: string) => void;
  openHosted: (title?: string) => void;
  /** 托管结束（执行中止/完成），回到自由浏览态 */
  endHosted: () => void;
  /** 显示/收起浏览器列 */
  toggleBrowser: () => void;
}

function isHttpUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}

export const useEmbedBrowser = create<EmbedBrowserState>((set, get) => ({
  open: true,
  url: null,
  pageUrl: null,
  webContentsId: null,
  engineDriven: false,
  setEngineDriven: (v) => set({ engineDriven: v }),
  setWebContentsId: (id) => set({ webContentsId: id }),
  title: '浏览器',
  hosted: false,
  openUrl: (url, title) => {
    if (!isHttpUrl(url)) return;
    // 用户主动导航（快捷入口/地址栏/打开原帖）必须结束托管态：
    // 托管中 webview 被主进程原生执行视图遮住，导航会"看不见地"发生在底层，
    // 表现为地址栏/链接点了没反应、页面永远停在旧站点
    set({ open: true, hosted: false, url, pageUrl: url, title: title?.trim() || '浏览器' });
  },
  syncUrl: (url) => {
    // 只写 pageUrl（实际所在页）：绝不能回写 url —— url 驱动 webview 的 src 属性，
    // 重定向（douyin→/jingxuan、kuaishou→/new-reco）会造成 src 回写 → 强制重载 → 再重定向的死循环
    set({ pageUrl: url });
  },
  adoptUrl: (url) => {
    // 引擎直驱场景专用：guest 已真实落地该页，让 store.url 跟随（防组件重挂时 src 弹回旧页）。
    // 与 syncUrl 的区别：同时更新 url 与 pageUrl；src 同值不会触发重载（effect 有 lastLoaded 守卫）。
    set({ url, pageUrl: url });
  },
  openHosted: (title) => {
    set({ open: true, hosted: true, title: title?.trim() || '获客执行现场' });
  },
  endHosted: () => {
    // 对齐导航目标 = 执行现场最后所在页：webview 重挂时加载它，而不是弹回执行前的旧站点
    const last = get().pageUrl;
    set((s) => ({ hosted: false, title: '浏览器', ...(last && isHttpUrl(last) ? { url: last } : {}) }));
  },
  toggleBrowser: () => {
    set((s) => ({ open: !s.open }));
  },
}));
