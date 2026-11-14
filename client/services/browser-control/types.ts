/**
 * 浏览器控制模块 —— 标准接口契约
 *
 * 抽离目标：把散落在 inapp-browser（独立窗口）/ publish/browser/container（容器原语）/
 * mining/cruise（巡视编排）里的浏览器控制能力，收敛为一套统一的标准接口：
 *
 *   1. 内容获取：navigate 后读取 url / title / 可见文本 / 截图 / 滚动位置
 *   2. 操作：导航、执行 JS、滚动、点击、等待 URL、后退
 *   3. 巡视：URL 队列循环 [导航 → 拟人停留 → 采集] + 进度广播 + 可中止
 *
 * 会话两种模式（复用 publish/browser/container 的既有能力）：
 *   - window   独立 BrowserWindow（人工可视，扫码/发布等）
 *   - embedded 内嵌主窗 WebContentsView（执行现场，不弹独立窗）
 */

/** 会话承载模式 */
export type BrowserControlMode = 'window' | 'embedded';

/** 会话元信息（不含重对象，IPC 可直接传输） */
export interface BrowserControlInfo {
  id: string;
  mode: BrowserControlMode;
  url: string;
}

/** 内容获取选项 */
export interface ContentOptions {
  /** 是否附带页面截图（JPEG base64，默认 false） */
  screenshot?: boolean;
  /** 可见文本截断长度（默认 8000 字符） */
  textLimit?: number;
}

/** 页面内容快照 —— 浏览器内容获取的标准返回 */
export interface BrowserPageContent {
  url: string;
  title: string;
  /** body.innerText 可见文本（按 textLimit 截断） */
  text: string;
  /** 截断前的完整文本长度 */
  textLength: number;
  /** 页面截图（JPEG base64），仅 screenshot=true 时存在 */
  screenshotBase64?: string;
  /** 视口与文档滚动信息 */
  viewport: {
    width: number;
    height: number;
    scrollY: number;
    scrollHeight: number;
  };
  capturedAt: string;
}

/** 滚动操作结果 */
export interface BrowserScrollInfo {
  scrollY: number;
  scrollHeight: number;
  /** 已滚动到文档底部 */
  atBottom: boolean;
}

/** 巡视单站结果 */
export interface BrowserPatrolStop {
  url: string;
  ok: boolean;
  /** 页面标题（导航成功时） */
  title?: string;
  /** 可见文本长度（采集成功时） */
  textLength?: number;
  /** 页面截图 base64（options.capture.screenshot=true 时） */
  screenshot?: string;
  /** 可见文本（options.capture.text=true 时，按 textLimit 截断） */
  text?: string;
  error?: string;
  /** 本站耗时 ms */
  durationMs: number;
  at: string;
}

/** 巡视进度事件（主进程 → 渲染层 broadcast: browserctl:patrol-progress） */
export interface BrowserPatrolProgress {
  runId: string;
  phase: 'navigating' | 'dwelling' | 'capturing' | 'done' | 'aborted';
  /** 当前站序号（0 起） */
  index: number;
  /** 总站数 = urls × rounds */
  total: number;
  /** 当前轮次（1 起） */
  round: number;
  rounds: number;
  url: string;
  message: string;
}

/** 巡视选项 */
export interface BrowserPatrolOptions {
  /** 巡视目标 URL 列表（http/https） */
  urls: string[];
  /** 每站拟人停留区间 ms（默认 [3000, 8000]，每站区间内随机） */
  dwellMs?: [number, number];
  /** 巡视轮数（默认 1 = 每站一次；>1 时逐轮循环整张列表） */
  rounds?: number;
  /** 采集配置（默认只采文本） */
  capture?: { text?: boolean; screenshot?: boolean; textLimit?: number };
  /** 会话 id（默认复用/创建 default 会话） */
  sessionId?: string;
  /** 会话模式（默认 embedded 内嵌执行现场） */
  mode?: BrowserControlMode;
  /** 单批时长上限 ms（拟人保护，默认 40 分钟，超限自动收尾） */
  maxDurationMs?: number;
}

/** 巡视实时状态（IPC: browserctl:patrolStatus） */
export interface BrowserPatrolStatus {
  running: boolean;
  runId: string | null;
  index: number;
  total: number;
  round: number;
  rounds: number;
  detail: string;
  startedAt?: string;
}

/** 巡视结果事件（broadcast: browserctl:patrol-result）+ IPC 终值 */
export interface BrowserPatrolResult {
  runId: string;
  status: 'Done' | 'Aborted';
  stops: BrowserPatrolStop[];
  startedAt: string;
  finishedAt: string;
}

/**
 * 浏览器控制标准接口 —— 一个会话 = 一个可控的浏览器现场。
 * 实现见 controller.ts（包装 publish/browser/container 的容器与等待原语）。
 */
export interface BrowserControlSession {
  readonly id: string;
  readonly mode: BrowserControlMode;
  /** 当前 URL（页面未加载完也可能是 about:blank 等） */
  getUrl(): string;
  /** 是否仍然可用（窗口/视图未销毁） */
  isAlive(): boolean;
  /** 导航到目标 URL（仅 http/https；settleMs 导航后再停留 ms） */
  navigate(url: string, opts?: { settleMs?: number }): Promise<void>;
  /** 内容获取：url / title / 可见文本 / 可选截图 / 视口信息 */
  getContent(opts?: ContentOptions): Promise<BrowserPageContent>;
  /** 仅截图（JPEG base64，最长边压到 1280） */
  screenshot(): Promise<string>;
  /** 在页面里执行任意 JS（返回 JSON 可序列化结果） */
  executeJs<T = unknown>(code: string): Promise<T>;
  /** 相对滚动 px（负数向上），返回滚动位置与是否到底 */
  scrollBy(px: number): Promise<BrowserScrollInfo>;
  /** 按 CSS 选择器点击（每 300ms 重试直到超时，默认 5000ms）；返回是否点到 */
  click(selector: string, opts?: { timeoutMs?: number }): Promise<boolean>;
  /** 等待 URL 包含 pattern（复用容器 waitUrl） */
  waitUrl(pattern: string, timeoutMs?: number): Promise<string>;
  /** 后退一页 */
  back(): Promise<void>;
  /** 关闭并注销会话 */
  close(): void;
}
