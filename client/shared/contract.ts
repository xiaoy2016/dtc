/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约。
 * 该文件只允许包含类型（编译后为空模块），禁止引入任何运行时依赖。
 */

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

/**
 * 支持的模型服务商。
 * 2026-09-20 移除 'gemini'：用户不使用，且其原生协议需把 API Key 拼进 URL query，
 * 与其余三家的 OpenAI 兼容协议（Authorization 头）不一致，删除后收敛为单一协议分支。
 */
export type LLMProviderId = 'openai' | 'deepseek' | 'custom';

export interface LLMRequest {
  provider: LLMProviderId;
  /**
   * 已废弃：渲染层不再传明文 Key（明文只存主进程加密区，见 SecureStoreApi）。
   * 保留该字段用于向后兼容，主进程以加密区取到的 Key 为准，此处传入值会被忽略。
   */
  apiKey?: string;
  model: string;
  /** 自定义 OpenAI 兼容端点，provider 为 custom 时必填 */
  baseUrl?: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** 用于主进程侧取消请求 */
  signalId?: string;
}

export interface LLMUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LLMResponse {
  text: string;
  usage?: LLMUsage;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  electron: string;
  chrome: string;
  node: string;
  userDataPath: string;
  isPackaged: boolean;
}

export interface OpenFileOptions {
  title?: string;
  filters?: { name: string; extensions: string[] }[];
  properties?: ('openFile' | 'multiSelections' | 'openDirectory')[];
}

export interface SaveFileOptions {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface StoreApi {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

/**
 * 敏感配置存储（主进程 safeStorage 加密）。
 * 明文永不回传渲染层，这里只暴露「是否已配置 + 掩码预览」与写入 / 清除能力。
 */
export interface SecureStoreApi {
  /** 查询状态：`configured` 是否已配置，`preview` 为掩码预览（未配置时为空串） */
  get(key: string): Promise<{ configured: boolean; preview: string }>;
  /** 写入（传空串等同于清除）；系统不支持安全存储时抛出异常 */
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface WindowApi {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
}

export interface DialogApi {
  openFile(options?: OpenFileOptions): Promise<string[]>;
  saveFile(options?: SaveFileOptions): Promise<string | null>;
}

export interface FsApi {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  /** 保存 base64 JPEG 封面图到 userData/cover，返回本地绝对路径 */
  saveCoverImage(base64: string): Promise<string>;
  /** 读取本地图片转 base64（渲染进程加载本地图片用，绕过 file:// 安全限制） */
  readImageBase64(path: string): Promise<string>;
}

export interface ShellApi {
  openExternal(url: string): Promise<void>;
  showItemInFolder(path: string): Promise<void>;
}

export interface BrowserApi {
  /** 内置浏览器窗口打开第三方页面（凭证获取 / 平台发布页） */
  open(url: string, title?: string): Promise<void>;
}

export interface EmbedHostApi {
  /**
   * 渲染层上报内嵌执行现场区域（视口坐标 == 主窗内容区坐标）。
   * 挖掘/互动自动化的 WebContentsView 按此区域挂载；宽/高为 0 = 面板被关闭（解除挂载并中止等待）。
   */
  setBounds(rect: { x: number; y: number; width: number; height: number }): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* 浏览器控制（标准接口：内容获取 / 操作 / 巡视）                        */
/* 主进程实现见 electron/services/browser-control，经 bridge.browserctl 调用 */
/* ------------------------------------------------------------------ */

/** 会话承载模式：window 独立窗口 / embedded 内嵌主窗执行现场 */
export type BrowserControlMode = 'window' | 'embedded';

/** 会话元信息 */
export interface BrowserControlInfo {
  id: string;
  mode: BrowserControlMode;
  url: string;
}

/** 内容获取选项 */
export interface BrowserContentOptions {
  /** 是否附带页面截图（JPEG base64，默认 false） */
  screenshot?: boolean;
  /** 可见文本截断长度（默认 8000 字符） */
  textLimit?: number;
}

/** 页面内容快照 */
export interface BrowserPageContent {
  url: string;
  title: string;
  /** body.innerText 可见文本（按 textLimit 截断） */
  text: string;
  textLength: number;
  screenshotBase64?: string;
  viewport: { width: number; height: number; scrollY: number; scrollHeight: number };
  capturedAt: string;
}

/** 滚动结果 */
export interface BrowserScrollInfo {
  scrollY: number;
  scrollHeight: number;
  atBottom: boolean;
}

/** 巡视单站结果 */
export interface BrowserPatrolStop {
  url: string;
  ok: boolean;
  title?: string;
  textLength?: number;
  screenshot?: string;
  text?: string;
  error?: string;
  durationMs: number;
  at: string;
}

/** 巡视进度（主进程广播 browserctl:patrol-progress） */
export interface BrowserPatrolProgress {
  runId: string;
  phase: 'navigating' | 'dwelling' | 'capturing' | 'done' | 'aborted';
  index: number;
  total: number;
  round: number;
  rounds: number;
  url: string;
  message: string;
}

/** 巡视选项 */
export interface BrowserPatrolOptions {
  urls: string[];
  /** 每站拟人停留区间 ms（默认 [3000, 8000]） */
  dwellMs?: [number, number];
  /** 轮数（默认 1） */
  rounds?: number;
  /** 采集配置（默认只采文本） */
  capture?: { text?: boolean; screenshot?: boolean; textLimit?: number };
  sessionId?: string;
  mode?: BrowserControlMode;
  /** 单批时长上限 ms（默认 40 分钟） */
  maxDurationMs?: number;
}

/** 巡视实时状态 */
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

/** 巡视终值（广播 browserctl:patrol-result / patrolStart 返回值） */
export interface BrowserPatrolResult {
  runId: string;
  status: 'Done' | 'Aborted';
  stops: BrowserPatrolStop[];
  startedAt: string;
  finishedAt: string;
}

/** browserctl:* 通道统一返回包裹：异常不抛到渲染层，转 ok/message */
export type BrowserCtlResult<T> = { ok: true; data: T } | { ok: false; message: string };

export interface BrowserControlApi {
  /** 复用或创建会话（默认 embedded 内嵌模式，id 默认 default） */
  sessionEnsure(opts?: { id?: string; mode?: BrowserControlMode; navigateTo?: string }): Promise<BrowserCtlResult<BrowserControlInfo>>;
  sessionGet(id: string): Promise<BrowserCtlResult<BrowserControlInfo | null>>;
  sessionList(): Promise<BrowserCtlResult<BrowserControlInfo[]>>;
  sessionClose(id: string): Promise<BrowserCtlResult<boolean>>;
  /** 导航（仅 http/https） */
  navigate(id: string, url: string, opts?: { settleMs?: number }): Promise<BrowserCtlResult<boolean>>;
  /** 内容获取：url/title/可见文本/可选截图/视口 */
  getContent(id: string, opts?: BrowserContentOptions): Promise<BrowserCtlResult<BrowserPageContent>>;
  screenshot(id: string): Promise<BrowserCtlResult<string>>;
  /** 页内执行 JS（返回 JSON 可序列化结果） */
  execute(id: string, code: string): Promise<BrowserCtlResult<unknown>>;
  scroll(id: string, px: number): Promise<BrowserCtlResult<BrowserScrollInfo>>;
  click(id: string, selector: string, opts?: { timeoutMs?: number }): Promise<BrowserCtlResult<boolean>>;
  waitUrl(id: string, pattern: string, timeoutMs?: number): Promise<BrowserCtlResult<string>>;
  back(id: string): Promise<BrowserCtlResult<boolean>>;
  /** 启动巡视批次（互斥；进度/结果经广播推送，本调用在批次结束后返回终值） */
  patrolStart(options: BrowserPatrolOptions): Promise<BrowserCtlResult<BrowserPatrolResult>>;
  /** 停止当前巡视批次（即时生效） */
  patrolStop(): Promise<BrowserCtlResult<boolean>>;
  patrolStatus(): Promise<BrowserCtlResult<BrowserPatrolStatus>>;
}

/* ---------------- B2B 企业获客流水线（获客执行台 3.0） ---------------- */

/** 数据源类型：招投标 / 招聘 / 工商 / B2B 目录 / 社媒与搜索（抖音/快手/百度等泛浏览站） */
export type B2bSourceType = 'bid' | 'recruit' | 'gongshang' | 'b2b' | 'media';

/** ① 生成画像：AI 分析官网/产品线产出的 ICP（单画像模型，仅保留最新一份） */
export interface B2bIcpProfile {
  id: string;
  industry: string;
  productLine: string;
  /** ICP 关键词（公司名/经营范围命中计分） */
  keywords: string[];
  /** 目标区域 */
  regions: string[];
  sizeHint: string;
  /** 用户输入的官网/产品线原始描述 */
  rawInput: string;
  createdAt: string;
}

/** ② 采集数据源（网页浏览方案，列表选择器可配置） */
export interface B2bSource {
  id: string;
  name: string;
  type: B2bSourceType;
  url: string;
  listSelector?: string;
  titleSelector?: string;
  companySelector?: string;
  regionSelector?: string;
  enabled: boolean;
  createdAt: string;
}

/** ④⑤ 企业线索：信号识别 + 评分（1-10）后的公司 */
export interface B2bCompany {
  id: string;
  icpId: string;
  name: string;
  source: B2bSourceType;
  sourceUrl: string;
  website: string;
  region: string;
  scale: string;
  /** 信号 key：bid 发标 / recruit 招聘 / finance 融资 / new 新设立 */
  signals: string[];
  /** V3 弱关联标签（T-07-026）：partial 低置信默认隐藏（线索池 includePartial 开启可见） */
  relevance?: 'relevant' | 'partial' | 'noise';
  relevanceScore?: number;
  /** 来源浏览日志 id */
  logId?: string;
  /** ICP 匹配 1-10 分 */
  score: number;
  status: 'New' | 'Imported' | 'Ignored';
  firstSeenAt: string;
  updatedAt: string;
}

/** 一次采集批次汇总 */
export interface B2bCollectSummary {
  collected: number;
  created: number;
  deduped: number;
  sources: Array<{ name: string; count: number; error?: string }>;
  /** 旧字段：纯文本日志（保留向后兼容；新渲染层优先读 events） */
  logs: string[];
  /** P1-4 结构化事件流：phase/level/可操作建议，CruiseCard 据此渲染操作按钮 */
  events?: B2bCruiseEvent[];
}

/** P1-4 结构化巡航事件：比文本日志多 level + 可操作建议 */
export interface B2bCruiseEvent {
  phase: 'login' | 'navigate' | 'scroll' | 'extract' | 'analyze' | 'ai' | 'done' | 'error';
  /** info=过程 warn=需注意 error=失败 success=有产出 */
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  /** 可操作建议（渲染层渲染按钮）：gotoManual=回③人工调整 gotoIcp=回①画像 retry=重试 */
  action?: { type: 'gotoManual' | 'gotoIcp' | 'retry'; label: string };
}

/** ④ 自动巡航 AI 配置（渲染层传模型选择；API Key 永远由主进程从加密区注入） */
export interface B2bCruiseAiConfig {
  provider: LLMProviderId;
  model: string;
  baseUrl?: string;
}

/** 巡航模式（V3 语义调整）：
 *  - humanWatch 单步手动模式（V3 起不再是默认）：AI 只提炼「人当前看到的页面」，一页一分析，由用户手动翻页驱动；
 *  - auto 半自动：滚动+提取+AI 挑页循环；V3 由自主巡航引擎（b2bSession.start）接管为主路径，
 *    本字段保留兼容 V2 调用方，默认值的切换在 store 层完成（T-01-035）。 */
export type B2bCruiseMode = 'humanWatch' | 'auto';

/** ④ 自动巡航输入：人工确认的页面（原地巡航，不重载）+ ICP + 模型配置 */
export interface B2bCruiseInput {
  /** 人工确认的浏览器当前页 URL（http/https） */
  url: string;
  /** 人工确认页所在 webview 的 webContentsId（主进程据此驱动同一页面原地巡航） */
  webContentsId?: number;
  /** 选中数据源 id（提供类型与选择器配置；缺省按 URL 推断类型兜底） */
  sourceId?: string;
  /** 每页滚动轮数（默认 6，上限 20；仅 auto 模式） */
  rounds?: number;
  /** 站内巡航页数上限（默认 4，上限 10；AI 挑选同源后续页；仅 auto 模式） */
  maxPages?: number;
  /** 巡航模式（缺省 = humanWatch 人盯盘） */
  mode?: B2bCruiseMode;
  /** AI 配置（缺省或未配 Key 时回落 DOM 选择器提取） */
  ai?: B2bCruiseAiConfig;
  /** V3 AI 摘要模式（R7 三段式）：off=不摘要 / local=仅本地 digest / ai=AI 三段式（默认 ai，有 ai 配置时） */
  aiSummaryMode?: 'off' | 'local' | 'ai';
}

/** B2B 流水线桥接 API（六步：画像→采集→清洗→信号→评分→入表） */
export interface B2bApi {
  /** 取当前 ICP 画像 */
  icpGet(): Promise<B2bIcpProfile | null>;
  /** 保存画像（AI 生成在渲染层完成后调此接口持久化） */
  icpSave(profile: B2bIcpProfile): Promise<B2bIcpProfile>;
  /** 数据源列表 */
  sourceList(): Promise<B2bSource[]>;
  /** 新增/更新数据源 */
  sourceSave(source: B2bSource): Promise<B2bSource>;
  sourceRemove(id: string): Promise<void>;
  /** 首次使用预置默认数据源（招投标/招聘等） */
  sourceEnsureDefaults(): Promise<B2bSource[]>;
  /** ②-⑤ 执行一轮采集（浏览数据源 → 提取 → 清洗去重 → 信号识别 → ICP 评分） */
  collect(): Promise<B2bCollectSummary>;
  /**
   * ④ 自动巡航（AI 驱动）：在人工确认的页面上原地启动——
   * 拟人滚动 + DOM 兜底提取 + ICP×页面内容 AI 线索分析 + AI 挑选同源后续页实现整站巡航。
   * 进度经 b2b:progress 事件推送（phase 含 analyzing/navigating）。
   * mode=humanWatch（默认）：单页分析后返回，由用户翻页再触发；mode=auto：整站循环。
   */
  cruise(input: B2bCruiseInput): Promise<B2bCollectSummary>;
  /**
   * ④ 人盯盘单步：对人工确认的当前页执行一次「鼠标轨迹 → 文本快照 → ICP 匹配
   * → DOM 兜底提取 → AI 整理 → 入库」，不滚动、不翻页、不循环。
   * 由用户手动翻页后再次调用——AI 只提炼"人看到的页面"。
   */
  cruiseHumanStep(input: B2bCruiseInput): Promise<B2bCollectSummary>;
  /** 请求中止当前自动巡航批次（轮次间即时生效） */
  cruiseStop(): Promise<boolean>;
  /** 企业线索池（评分倒序；includePartial=true 时显示低置信线索） */
  companyList(query?: { minScore?: number; includePartial?: boolean }): Promise<B2bCompany[]>;
  /** 忽略线索 */
  companyIgnore(id: string): Promise<void>;
  /** ⑥ 整理入表：达到阈值的企业写入 CRM（leads）并生成跟进任务 */
  pushToCrm(minScore: number): Promise<{ pushed: number; deduped: number }>;
  /** ⑥ 单条入表（精确推送指定企业，不受阈值影响） */
  pushOne(id: string): Promise<{ pushed: number; deduped: number }>;
  /** 重置工作流：清空 ICP/网站池/浏览日志/线索池等全部工作流数据（用户决策 2026-09-28） */
  resetWorkflow(): Promise<{ cleared: string[] }>;
}

/* ---------------- B2B V3：自主浏览引擎（网站池 / 浏览日志 / 巡航会话） ----------------
 * 契约原则：全部新增字段可选可缺省，不破坏 V2 既有契约（T-01-013）。
 * 事件通道：'b2b:cruise-event'（主进程 → 渲染层，payload 为 B2bCruiseEvent，引擎 WP-08 实装）。
 */

/** 站点登录策略：none=全站免登 / optional=部分页面免登 / required=登录后才有浏览价值 */
export type B2bLoginPolicy = 'none' | 'optional' | 'required';

/** 免登录公共页：登录墙命中后引擎按序尝试的替代页面（R3 柔性路由） */
export interface B2bPublicPath {
  url: string;
  note?: string;
}

/** 网站池站点（V3 ② 步）：替代 V2 数据源（B2bSource 渐进退役，迁移期并存） */
export interface B2bSite {
  id: string;
  name: string;
  homepage: string;
  type: B2bSourceType;
  loginPolicy: B2bLoginPolicy;
  /** 免登录公共页（≤10；同域校验由主进程负责） */
  publicPaths: B2bPublicPath[];
  /** 用户备注：这个站怎么看 */
  notes?: string;
  enabled: boolean;
  createdAt: string;
}

/** 浏览动作枚举（browse_logs.action）：引擎/管线的每个可审计阶段一条（R4） */
export type B2bBrowseAction =
  | 'session-start'
  | 'session-end'
  | 'site-enter'
  | 'page-loaded'
  | 'browsed'
  | 'summarized'
  | 'login-wall'
  | 'rerouted'
  | 'cooldown'
  | 'skipped-budget'
  | 'empty-page'
  | 'lead-found';

/** 登录态：unknown = 判据不足（V3 哲学：按可看处理，不终止） */
export type B2bLoginState = 'logged-in' | 'logged-out' | 'unknown' | 'cooldown';

/** 弱关联标签：relevant=进管线 / partial=低置信可看 / noise=放弃入库但留日志（R5） */
export type B2bRelevance = 'relevant' | 'partial' | 'noise';

/** 浏览日志：一行 = 引擎的一次可审计动作 */
export interface B2bBrowseLog {
  id: string;
  sessionId: string;
  siteId: string;
  url: string;
  title: string;
  visitedAt: string;
  /** 停留时长 ms（拟人指标，R6） */
  dwellMs?: number;
  /** 滚动深度 0-1 */
  scrollDepth?: number;
  action: B2bBrowseAction;
  loginState?: B2bLoginState;
  digestId?: string;
  /** AI 三段式摘要 id（关联 AiPageSummary 存储） */
  summaryId?: string;
  relevance?: B2bRelevance;
  relevanceScore?: number;
  extractCount?: number;
  leadCount?: number;
  referrerUrl?: string;
  /** 路由原因：login-wall='no-login' / rerouted='wall:site' / cooldown='risk' 等 */
  reason?: string;
  /** 用户反馈（相关/不相关），驱动 ICP 调优 */
  feedback?: 'up' | 'down';
}

/** 浏览日志查询条件（全可选） */
export interface B2bBrowseLogQuery {
  sessionId?: string;
  siteId?: string;
  action?: B2bBrowseAction;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

/** 巡航会话状态 */
export type B2bSessionStatus = 'running' | 'paused' | 'interrupted' | 'stopped' | 'finished' | 'failed';

/** 会话统计 */
export interface B2bSessionStats {
  pages: number;
  digests: number;
  leads: number;
  loginWalls: number;
  reroutes: number;
  cooldowns: number;
  skippedBudget: number;
  emptyPages: number;
}

/** 自主巡航会话（R1/R6）：引擎一次"慢慢看网站池"的完整上下文 */
export interface B2bCruiseSession {
  id: string;
  status: B2bSessionStatus;
  /** 预算快照 */
  budgets: B2bCruiseConfig;
  /** 站点轮转队列（siteId 有序，round-robin） */
  siteQueue: string[];
  currentSiteId?: string;
  startedAt: string;
  endedAt?: string;
  stats?: B2bSessionStats;
}

/** 巡航预算与开关（全部可选，主进程负责默认值与夹取） */
export interface B2bCruiseConfig {
  /** 每站页数上限（默认 5） */
  perSitePages?: number;
  /** 每站停留分钟数上限（默认 8） */
  perSiteMinutes?: number;
  /** 全局会话分钟数上限（默认 30） */
  globalMinutes?: number;
  /** 能搜就按 ICP 搜（用户目标：看到 → 搜索引导注意），默认 true */
  allowSearchFill?: boolean;
  /** AI 摘要模式：off=不摘要 local=仅本地 digest ai=三段式 AI（默认 ai，无 Key 自动降级 local） */
  aiSummaryMode?: 'off' | 'local' | 'ai';
  /** 每站搜索关键词轮换预算（默认 3） */
  searchKeywordsPerSite?: number;
  /** 标准浏览路径：每个关键词的结果页看几个详情（内容+评论），默认 3 */
  detailsPerKeyword?: number;
}

/** 页面摘要（R5「看到什么记什么」）：Reader 全量产出，无前置 ICP 过滤 */
export interface PageDigest {
  digestId: string;
  url: string;
  title: string;
  headings: string[];
  /** 信息量排序后的正文/列表/评论段（≤30 段） */
  blocks: string[];
  /** 实体命中（供相关性与信号识别） */
  entities: { companies: string[]; regions: string[]; dates: string[]; amounts: string[] };
  /** ICP 关键词命中（只标注，不过滤） */
  keywordsHit: string[];
  /** 本地弱相关预分 0-100 */
  relevancePre: number;
  createdAt: string;
}

/** 线索候选（T-16-006）：DetailExtractor 从 digest 结构化抽取的素材，每条必须带证据 */
export interface LeadCandidate {
  /** 公司名（正则抽取；空 = 待 AI 补全） */
  company: string;
  /** 电话/微信/邮箱等联系方式 */
  contacts: string[];
  region: string;
  /** 采购/招聘/中标等信号词 */
  signals: string[];
  /** 证据原文（digest 命中段落，线索可溯源的凭据） */
  evidence: string;
  url: string;
  /** 同页命中次数（越多越可信） */
  hits: number;
}

/** AI 三段式摘要（R7：看到什么 / 发现什么 / 总结什么） */
export interface AiPageSummary {
  summaryId: string;
  digestId: string;
  /** 看到什么：页面主体 ≤50 字 */
  saw: string;
  /** 发现什么：值得注意的信号列表（企业/采购/招聘/融资…） */
  found: string[];
  /** 总结什么：对该 ICP 的价值一句话（无关也直说） */
  summary: string;
  relevance: B2bRelevance;
  relevanceScore: number;
  confidence: number;
  promptVer: string;
  model?: string;
  createdAt: string;
}

/** 网站池 API */
export interface B2bSitesApi {
  list(): Promise<B2bSite[]>;
  upsert(site: B2bSite): Promise<B2bSite>;
  remove(id: string): Promise<void>;
  toggle(id: string, enabled: boolean): Promise<B2bSite>;
  ensureDefaults(): Promise<B2bSite[]>;
}

/** 浏览日志 API */
export interface B2bBlogApi {
  list(query?: B2bBrowseLogQuery): Promise<{ items: B2bBrowseLog[]; total: number }>;
  detail(id: string): Promise<{ log: B2bBrowseLog; digest: PageDigest | null; summary: AiPageSummary | null } | null>;
  exportLogs(opts: { format: 'json' | 'csv'; sessionId?: string; siteId?: string }): Promise<{ path: string }>;
  purge(retentionDays: number): Promise<{ removed: number }>;
  stats(query?: { siteId?: string }): Promise<{ actionCounts: Record<string, number>; total: number }>;
  /** 用户反馈：该页内容相关（up）/不相关（down），驱动 ICP 调优（T-07-009/010） */
  feedback(id: string, feedback: 'up' | 'down' | null): Promise<void>;
  /** digest 单阶段重算（T-07-006，ADR-0017）：凭原始 blocks 重建摘要，同 id UPSERT */
  digestRecompute(
    digestId: string,
    ai: B2bCruiseAiConfig
  ): Promise<{
    summary: AiPageSummary;
    processVersion: { model?: string; promptVer?: string; ruleVer?: string };
  }>;
}

/** 巡航会话 API（引擎控制台数据源；WP-08 实装） */
export interface B2bSessionApi {
  start(input: {
    config?: B2bCruiseConfig;
    siteIds?: string[];
    /** 渲染层浏览器列 webview 的 webContentsId（引擎原地驱动同一页面） */
    webContentsId?: number;
    /** AI 配置（模型选择来自渲染层设置；Key 由主进程注入） */
    ai?: B2bCruiseAiConfig;
  }): Promise<B2bCruiseSession>;
  pause(): Promise<B2bCruiseSession>;
  resume(): Promise<B2bCruiseSession>;
  stop(): Promise<B2bCruiseSession>;
  status(): Promise<B2bCruiseSession | null>;
  loginStates(): Promise<Array<{ siteId: string; state: B2bLoginState; checkedAt: string }>>;
}

/* ---------- B2B V3：巡航恢复决策（T-F4-005，ADR-0014） ---------- */

/**
 * 恢复决策模式：恢复是用户的显式决策，不是引擎的隐式行为（引擎永不静默续跑）。
 *  - continue：按核对算法只续未完成/失败节点，已完成的页与线索不会重复
 *  - restart-incomplete：incomplete/failed 节点置回待执行，从最近安全检查点重新进入
 *  - terminate：会话置 stopped，检查点保留（可后续再决策），不清理数据
 */
export type B2bRecoveryMode = 'continue' | 'restart-incomplete' | 'terminate';

/** 检查点节点分阶段四态统计（决策卡展示用） */
export interface B2bRecoveryNodeStat {
  stage: string;
  done: number;
  incomplete: number;
  failed: number;
}

/** 恢复决策卡会话项（interrupted/paused 残留会话） */
export interface B2bRecoveryItem {
  session: B2bCruiseSession;
  /** 各阶段节点状态统计 */
  nodes: B2bRecoveryNodeStat[];
  /** 未完成节点数（incomplete+failed）——「重跑未完成」影响说明的 N */
  pendingCount: number;
  /** 红线：true = 登录态/风控探测未通过（站点冷却中），「继续」选项不提供 */
  continueBlocked: boolean;
  /** 红线原因说明（continueBlocked 时展示） */
  blockReason?: string;
}

export interface B2bRecoveryApi {
  /** 列出可恢复会话（interrupted/paused 残留）+ 检查点节点统计 */
  list(): Promise<B2bRecoveryItem[]>;
  /** 执行恢复决策；terminate 返回 null */
  decide(mode: B2bRecoveryMode, webContentsId?: number): Promise<B2bCruiseSession | null>;
}

export interface LlmApi {
  chat(request: LLMRequest): Promise<LLMResponse>;
  abort(signalId: string): Promise<void>;
}

/* ------------------------------ OCR ------------------------------ */

export interface OcrLine {
  text: string;
  confidence: number;
  /** 归一化坐标（0~1），y 以图片顶部为原点 */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrResult {
  width: number;
  height: number;
  lines: OcrLine[];
  /** 主进程落盘路径（人工回溯原图用） */
  imagePath?: string;
}

export interface OcrApi {
  /** 输入 PNG/JPEG 的纯 base64（不带 dataURL 前缀） */
  recognize(base64: string): Promise<OcrResult>;
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
}

/* ------------------------------ Ops 线上运营 ------------------------------ */

/**
 * 运营平台标识（v0.4 起由采集账号域沿用：ChannelPlatform / collector_accounts 平台枚举）。
 * 排期/发布域类型（OpsScheduleItem 等）已随 T-DL-003/004 发布域下线删除。
 */
export type OpsPlatform = 'TikTok' | 'WeChatChannels' | 'OfficialAccount' | 'RedNote' | 'Kuaishou';

/* ------------------------------ Leads 线索 ------------------------------ */

export type LeadStatus = 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
export type LeadGrade = 'A' | 'B' | 'C';

/**
 * FR-E8 线索质量体系（设计：docs/需求/5-线索质量设计.html，ADR-0005/0006）
 * 质量标签与业务状态机（LeadStatus）正交：质量回答「可不可信」，状态回答「跟进到哪」。
 */
export type LeadQualityLabel =
  | 'pending'          // 待验证
  | 'verified'         // 已验证
  | 'excluded'         // 已排除
  | 'duplicate'        // 重复线索
  | 'invalid-contact'; // 无效联系方式

export type LeadQualityDimensionKey =
  | 'subject'    // 主体可信度
  | 'relevance'  // 业务相关性
  | 'signal'     // 需求信号
  | 'contact'    // 联系方式可信度
  | 'freshness'  // 时效性
  | 'evidence';  // 证据完整度

/** 单维度评估：分数 + 命中信号 + 扣分原因（FR-E8.1 可解释） */
export interface LeadQualityDimensionAssessment {
  key: LeadQualityDimensionKey;
  score: number;
  weight: number;
  signals: string[];
  deductions: string[];
}

/** 一次质量评估：规则/AI 双轨分别留痕，历史只增不覆盖 */
export interface LeadQualityAssessment {
  total: number;
  dimensions: LeadQualityDimensionAssessment[];
  ruleVersion: string;
  judgeSource: 'rule' | 'ai';
  assessedAt: string;
  evidenceRefs: string[];
}

/** 人工复核动作（FR-E8.2）：追加式，不覆盖原始证据与历史判定 */
export interface LeadQualityReviewEntry {
  action: 'verify' | 'invalidate' | 'markDuplicate' | 'markPending' | 'markInvalidContact' | 'exclude';
  by: string;
  at: string;
  note?: string;
}

/** 人工复核输入（FR-E8.2）：动作 + 操作者/备注；by 缺省 'user'（桌面单用户） */
export interface LeadQualityReviewInput {
  action: LeadQualityReviewEntry['action'];
  by?: string;
  note?: string;
}

export interface LeadQuality {
  label: LeadQualityLabel;
  /** 最近一次评估（冗余 latest 便于 UI 直读）；全量历史在 history */
  latest?: LeadQualityAssessment;
  history: LeadQualityAssessment[];
  reviewHistory: LeadQualityReviewEntry[];
}

export interface LeadFollowUpEntry {  date: string;
  content: string;
  user: string;
  nextFollowUp?: string;
}

/** 主进程下发的完整线索（已带默认值，可直接渲染） */
export interface LeadRecord {
  id: string;
  name: string;
  phone: string;
  source: string;
  grade: LeadGrade;
  demand: string;
  budget: number;
  status: LeadStatus;
  nextFollowUp: string;
  followUpCount: number;
  followUpHistory: LeadFollowUpEntry[];
  /** FR-E8 质量体系（label + 评估历史 + 复核历史）；存量行为空时由读取层补默认值 */
  quality?: LeadQuality;
  isCustomerCreated: boolean;
  fromCaptureId?: string | null;
  initialScore: number;
  suggestedReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadListQuery {
  status?: LeadStatus;
  source?: string;
  /** 模糊搜索姓名 / 电话 / 需求描述 */
  keyword?: string;
}

export interface LeadInsertInput {
  id: string;
  name: string;
  phone?: string;
  source: string;
  grade?: LeadGrade;
  demand?: string;
  budget?: number;
  status?: LeadStatus;
  nextFollowUp?: string;
  fromCaptureId?: string | null;
  initialScore?: number;
  suggestedReply?: string;
  /** 迁移存量时保留原始创建时间；不填则当前时间 */
  createdAt?: string;
}

export interface LeadPatchInput {
  name?: string;
  phone?: string;
  source?: string;
  grade?: LeadGrade;
  demand?: string;
  budget?: number;
  status?: LeadStatus;
  nextFollowUp?: string;
  followUpCount?: number;
  followUpHistory?: LeadFollowUpEntry[];
  isCustomerCreated?: boolean;
  initialScore?: number;
  suggestedReply?: string;
  /** FR-E8 质量体系整体写入（评估/复核由 reviewQuality 原子接口写入，渲染层一般不直改） */
  quality?: LeadQuality;
  /** FR-E9 软合并指针：被并记录指向主记录 id；主记录为 null（ADR-0007） */
  mergedInto?: string | null;
  /** FR-E9 身份键（L1~L3 匹配索引，标准化值不入展示；存量行由读取层补默认） */
  identity?: LeadIdentity;
}

/* ------------------------ FR-E9 线索去重与合并（6-线索去重.html） ------------------------ */

/**
 * 线索身份键：全部为标准化值（lead-normalize.ts 产出），仅作匹配索引。
 * 中英文名/简称/品牌与法人主体的关系依据不在本结构，进 LeadDuplicateMatch.basis。
 */
export interface LeadIdentity {
  creditCode: string;   // 统一社会信用代码（L1）
  websiteHost: string;  // 官网域名（L2，去 www）
  phones: string[];     // 标准化电话（L3）
  emails: string[];     // 标准化邮箱（L3）
  nameNorm: string;     // 名称归一键（L4/L5）
  regionNorm: string;   // 地区归一键（L4/L5 组合用）
}

export type LeadMatchLevel = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

/** 一次重复检测结果：命中规则 / 候选实体 / 置信度 / 依据全部落档（FR-E9.1 验收口径） */
export interface LeadDuplicateMatch {
  ruleLevel: LeadMatchLevel;
  matchedLeadId: string;
  confidence: 'high' | 'medium' | 'low';
  /** 匹配依据说明（含中英文名/简称/品牌与法人主体的对应关系及置信度说明） */
  basis: string;
  /** L5 相似度分值；精确键命中缺省 */
  similarity?: number;
}

export type LeadDupeStatus = 'pending' | 'merged' | 'dismissed';

/** lead_dupes 检测队列行：进队列的重复候选（自动合并路径同样落档，可追溯可撤销） */
export interface LeadDupe {
  id: string;
  /** 候选快照（入库前构造的检测输入） */
  candidate: LeadCandidate;
  matchedLeadId: string;
  match: LeadDuplicateMatch;
  status: LeadDupeStatus;
  createdAt: string;
  resolvedAt?: string;
}

/** 合并日志行（merge_log）：op=merge/undo 各记一行，撤销按 merge 行回放 */
export interface MergeLogEntry {
  id: string;
  masterId: string;
  slaveId: string;
  /** 关联的检测记录（人工合并可无） */
  dupeId?: string;
  /** 字段来源：补写到主记录的字段 → 来源 leadId（FR-E9.2 字段来源可追溯） */
  fieldSources: Record<string, string>;
  /** 关系迁移记录：指针迁移明细（ids 为被迁移的行 id，撤销按此精确回迁） */
  relationMoves: Array<{ table: string; fromLeadId: string; toLeadId: string; rows: number; ids: string[] }>;
  /** 被并记录合并前的质量标签（撤销恢复用） */
  slaveQualityLabel?: LeadQualityLabel;
  op: 'merge' | 'undo';
  by: string;
  at: string;
  note?: string;
}

/**
 * 线索管理（持久化在 SQLite）
 * 渲染层所有读写走 BridgeApi.lead，不直接操作 store
 */
export interface LeadUpsertResult {
  id: string;
  /** FR-E9 网关：命中复核队列时 id 为空串且 queued=true（不静默创建第二条正式记录） */
  queued?: boolean;
  /** FR-E9 网关：命中精确键自动合并时 masterId 指向主记录 */
  autoMerged?: boolean;
  masterId?: string;
  dupeId?: string;
  match?: LeadDuplicateMatch;
}

export interface LeadApi {
  /** 查询列表，支持状态 / 来源 / 关键词过滤 */
  list(query?: LeadListQuery): Promise<LeadRecord[]>;
  get(id: string): Promise<LeadRecord | null>;
  /** 新增单条（id 冲突时 UPDATE 基础字段；新档先过 FR-E9 去重网关，命中转队列/自动合并） */
  upsert(item: LeadInsertInput): Promise<LeadUpsertResult>;
  /** 批量新增（INSERT OR IGNORE，不覆盖已存在） */
  batchInsert(items: LeadInsertInput[]): Promise<string[]>;
  update(id: string, patch: LeadPatchInput): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
  /**
   * 线索成交原子链路（主进程同事务）：创建合同草稿（Quoted）+ 线索标记 Converted。
   * 已成交/已存在合同的线索会被拒绝，避免重复转化。
   */
  convertToContract(
    leadId: string,
    opts?: { amount?: number; items?: string[] }
  ): Promise<{ contractId: string }>;
  /**
   * 人工复核（FR-E8.2）：追加 reviewHistory 并更新质量标签。
   * 不覆盖原则：原始证据与历史评估（latest/history）只读保留，复核仅新增记录。
   */
  reviewQuality(id: string, review: LeadQualityReviewInput): Promise<LeadRecord | null>;
  /** FR-E9 检测队列读取（去重复核 UI 数据源） */
  dupeList(query?: { status?: LeadDupeStatus }): Promise<LeadDupe[]>;
  /** FR-E9 检测队列处置：merge = 按候选建档并软合并进匹配主记录；dismiss = 误报忽略 */
  dupeResolve(id: string, action: 'merge' | 'dismiss'): Promise<void>;
  /** FR-E9 人工合并：slave 软合并进 master（ADR-0007），留 merge_log 可撤销 */
  merge(masterId: string, slaveId: string, opts?: { note?: string }): Promise<void>;
  /** FR-E9 撤销合并：按 merge_log 回放恢复合并前关系（指针迁回、补写字段还原、dupe 回 pending） */
  undoMerge(mergeId: string): Promise<void>;
}

/* ------------------------------ 评论线索（获客专题 v0.4） ------------------------------ */

/** 评论线索阶段状态机（唯一来源，推进守卫在主进程 commentLead:advance） */
export type CommentLeadStage =
  | 'New'        // 待处理
  | 'Replied'    // 已公屏回复
  | 'Messaged'   // 已私信
  | 'Contacted'  // 已建联（拿到联系方式/加微）
  | 'Imported'   // 已转线索（进入 leads 表）
  | 'Discarded'; // 弃用

/** 执行轨迹动作（execution_log 条目，主进程统一追加，渲染层只读；mark=人工质量标记，T-AC-007） */
export type ExecutionAction = 'collect' | 'analyze' | 'reply' | 'dm' | 'advance' | 'mark' | 'error' | 'pause' | 'dedup';

export interface ExecutionLogEntry {
  at: string;
  action: ExecutionAction;
  detail: string;
  result?: string;
}

/** 评论线索质检标签（T-AC-006 闸门四值；pending_review=待复核默认 / verified=复核通过 / invalid=无效线索 / duplicate=同昵称疑同人需人工合并） */
export type CommentLeadQuality = 'pending_review' | 'verified' | 'invalid' | 'duplicate';

/** 评论线索完整记录（主进程下发，JSON 字段已反序列化） */
export interface CommentLeadRecord {
  id: string;
  platform: string;
  channelAccountId: string | null;
  contentRef: string;
  sourceType: 'owned' | 'public';
  authorName: string;
  /** 标准化昵称（闸门 normalizeNickname 产出；raw 原值保留在 authorNameRaw） */
  authorKey: string;
  commentText: string;
  commentCount: number;
  intentScore: number;
  intentSignals: string[];
  summary: string;
  suggestedReply: string;
  suggestedDm: string;
  hook: string;
  stage: CommentLeadStage;
  importedLeadId: string | null;
  executionLog: ExecutionLogEntry[];
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  /** 质检闸门：raw 昵称原值（标准化不覆盖原始名，T-AC-006） */
  authorNameRaw: string;
  /** 质检闸门：平台用户 id（OCR 场景可空；去重键优先用它） */
  authorUserId: string | null;
  /** 质检闸门质量标签（新线索默认 pending_review） */
  quality: CommentLeadQuality;
}

export interface CommentLeadQuery {
  stage?: CommentLeadStage;
  platform?: string;
  sourceType?: 'owned' | 'public';
  /** 质检质量标签过滤（T-AC-006） */
  quality?: CommentLeadQuality;
  /** 模糊搜索作者名 / 评论内容 / 摘要 */
  keyword?: string;
}

/** 批量入库输入（渲染层不传 authorKey，主进程按 platform + 归一化作者名生成并聚合） */
export interface CommentLeadUpsertInput {
  platform: string;
  channelAccountId?: string | null;
  contentRef?: string;
  sourceType: 'owned' | 'public';
  authorName: string;
  commentText: string;
  intentScore?: number;
  intentSignals?: string[];
  summary?: string;
  suggestedReply?: string;
  suggestedDm?: string;
  hook?: string;
  /** 平台用户 id（可空：OCR 场景缺省；质检闸门去重键优先用它，T-AC-006） */
  platformUserId?: string | null;
  logEntry?: ExecutionLogEntry;
}

export interface CommentLeadStats {
  stageCounts: Record<CommentLeadStage, number>;
  platformCounts: Record<string, number>;
  /** 质检质量标签分布（T-AC-006 闸门四值） */
  byQuality: Record<CommentLeadQuality, number>;
  /** 近 7 日建联数（按 execution_log 中 advance -> Contacted 计） */
  weeklyContacted: number;
  /** 近 7 日每日新增（旧→新，长度 7） */
  last7DaysNew: number[];
}

/**
 * 评论线索管理（持久化在 SQLite comment_leads 表）
 * 聚合规则：同一 authorKey 仅一行；重复捕获 count+1 / lastSeen 更新 / score 取最高（主进程完成）。
 */
export interface CommentLeadApi {
  list(query?: CommentLeadQuery): Promise<CommentLeadRecord[]>;
  get(id: string): Promise<CommentLeadRecord | null>;
  upsert(items: CommentLeadUpsertInput[]): Promise<{
    created: number;
    updated: number;
    /** 本次涉及的全部线索记录（新→旧含更新项），供截图证据关联 lead id */
    records: CommentLeadRecord[];
  }>;
  /** 阶段推进（非法迁移由主进程抛错拒绝；logEntry 随推进写入执行轨迹） */
  advance(id: string, toStage: CommentLeadStage, logEntry?: ExecutionLogEntry): Promise<CommentLeadRecord>;
  /**
   * 人工质检标记（T-AC-007 mark_lead 唯一落库通道）：更新 quality 并以 mark 轨迹留痕。
   * duplicate 为闸门系统标签不可人工设置；实体缺失抛错。
   */
  setQuality(
    id: string,
    quality: Exclude<CommentLeadQuality, 'duplicate'>,
    logEntry?: ExecutionLogEntry
  ): Promise<CommentLeadRecord>;
  /** 转线索后回写 leads.id 关联（imported_lead_id 真值在 comment_leads 侧） */
  linkLead(id: string, leadId: string): Promise<CommentLeadRecord>;
  /**
   * 转线索原子链路（主进程同事务）：FR-E9 去重网关 → 新建 leads（或自动合并）→ 推进
   * Imported → 回写 imported_lead_id。命中复核队列时不建档、阶段不推进（dedup:queued 留档）。
   * 任一步失败整体回滚，不会留下「已 Imported 但未回写」的中间态。
   */
  importAsLead(
    commentLeadId: string,
    lead: LeadInsertInput,
    logEntry: ExecutionLogEntry
  ): Promise<CommentLeadRecord>;
  remove(id: string): Promise<void>;
  stats(): Promise<CommentLeadStats>;
}

/* ------------------------------ 截图证据 / 跟进 / 需求推测（获客执行台 v1.0 · doc5） ------------------------------ */

/** 评论线索截图证据来源 */
export type EvidenceSource = 'cruise' | 'manual';

/** 截图证据记录（图片文件在主进程 userData/evidence/<leadId>/，记录存 SQLite） */
export interface CommentEvidence {
  id: string;
  /** 关联的评论线索 id */
  leadId: string;
  /** 图片绝对路径（渲染层经 fs:readImageBase64 读取展示） */
  imagePath: string;
  /** 截图时 OCR 摘要（≤500 字，回溯上下文用） */
  ocrText: string;
  source: EvidenceSource;
  platform: string;
  createdAt: string;
}

/** 跟进记录（评论线索的人工跟进闭环：备注 + 下次跟进时间提醒） */
export interface FollowUpRecord {
  id: string;
  leadId: string;
  note: string;
  /** 下次跟进时间（ISO，可空 = 仅记录不提醒） */
  nextAt: string | null;
  done: boolean;
  createdAt: string;
  doneAt: string | null;
}

export interface FollowUpInput {
  leadId: string;
  note: string;
  nextAt?: string | null;
}

/** 需求推测卡（AI 从评论推测的客户需求结构化结果） */
export interface DemandCard {
  /** 需求类型：求购/问价/求推荐/痛点/对比/本地匹配/时效（自定义短语） */
  demandType: string;
  /** 紧急度：高/中/低 */
  urgency: 'high' | 'medium' | 'low';
  /** 预算线索（无则空串） */
  budgetHint: string;
  /** 城市/小区线索（无则空串） */
  cityHint: string;
  /** 建议跟进动作（一句话） */
  nextAction: string;
  /** 推荐钩子 */
  hook: string;
}

/** 截图证据 API（主进程落盘 + SQLite 记录） */
export interface CommentEvidenceApi {
  /** 附件截图：base64 写盘并入库（source=cruise 由管线自动挂，manual 由用户手动挂）；dedupeKey 为质检闸门证据幂等键（同键跳过由闸门负责，此处仅落库） */
  attach(
    leadId: string,
    base64: string,
    opts?: { ocrText?: string; source?: EvidenceSource; platform?: string; dedupeKey?: string }
  ): Promise<CommentEvidence>;
  list(leadId: string): Promise<CommentEvidence[]>;
  remove(id: string): Promise<void>;
}

/** 跟进 API */
export interface FollowUpApi {
  add(input: FollowUpInput): Promise<FollowUpRecord>;
  listByLead(leadId: string): Promise<FollowUpRecord[]>;
  /** 到期/逾期清单（done=0 且有 nextAt，升序） */
  due(): Promise<FollowUpRecord[]>;
  complete(id: string): Promise<FollowUpRecord>;
  remove(id: string): Promise<void>;
}

/* ------------------------------ 获客执行域（挖掘引擎 / 建联执行器） ------------------------------ */

/** 自动化等级：L0 仅建议 / L1 确认执行（默认）/ L2 评论回复自动发送（私信永远 L1） */
export type MiningAutomationLevel = 'L0' | 'L1' | 'L2';

/** 自动化配置（唯一真值在主进程；渲染层只读 + 发起修改） */
export interface MiningAutomationConfig {
  level: MiningAutomationLevel;
  /** 执行时段白名单 [起始小时, 结束小时)，如 [9, 21] */
  activeHours: [number, number];
  /** 每日发送上限（回复 + 私信合计） */
  dailyLimit: number;
  /** 动作随机间隔下限（秒） */
  minIntervalSec: number;
  /** 动作随机间隔上限（秒） */
  maxIntervalSec: number;
}

/** 一次挖掘批次的目标（公域搜索页等；url/keyword 二选一） */
export interface MiningRunTarget {
  platform: string;
  accountId?: string;
  /** 显式指定目标 URL（如某条作品的评论页）；缺省用平台搜索页 */
  url?: string;
  /**
   * 手动两步模式：用户先在浏览器列打开目标页面，再点「开始挖掘」。
   * drill=true = 该 URL 直接按详情/评论页采集（滚动+截图），跳过搜索页链接抽取。
   */
  drill?: boolean;
  /** 公域搜索关键词 */
  keyword?: string;
}

/** 巡航参数（v0.4.3：自动滚动浏览，全部可选，主进程兜底默认值） */
export interface MiningCruiseOptions {
  /** 每个目标页最大滚动轮数（默认 40） */
  maxScrollsPerTarget?: number;
  /** 「合适线索」配额：本地启发式命中的候选达到该数即自动停止巡航（默认 20） */
  candidateQuota?: number;
  /** 搜索页下钻视频/笔记详情页数量上限（默认 6；0 = 不下钻） */
  drillPerTarget?: number;
}

export interface MiningRunInput {
  targets: MiningRunTarget[];
  cruise?: MiningCruiseOptions;
}

/** 验证码人工协助现场（v1.1：检测到验证码 → 暂停 → 截图+OCR 辅助 → 人工处理 → 恢复） */
export interface MiningCaptchaState {
  /** 场景类型：captcha=人机验证；login=登录墙（提示登录，同样等待人工处理后恢复） */
  kind: 'captcha' | 'login';
  /** 检测命中详情（文本特征/DOM 特征） */
  detail: string;
  /** 本批次第几次出现 */
  count: number;
  /** 现场截图（JPEG base64，前端 dataURL 展示） */
  base64: string;
  /** 截图 OCR 识别文本（辅助人工判断验证类型） */
  ocrText: string;
  at: string;
}

/** 巡航实时状态（渲染层在批次进行中轮询，驱动执行流进度展示） */
export interface MiningCruiseStatus {
  /** 当前批次 id（T-AC-007：Agent start_cruise 发起即取回；空闲为空串） */
  runId: string;
  running: boolean;
  phase: 'idle' | 'loading' | 'cruising' | 'drilling' | 'captcha' | 'analyzing' | 'done' | 'aborted';
  detail: string;
  targetsDone: number;
  targetsTotal: number;
  collected: number;
  qualified: number;
  failed: number;
  /** 待分析截图数（渲染层拉走后走 OCR + AI）——兼容保留，等价 shots.pending */
  shotsPending: number;
  /** 本批次因队列超限丢弃的截图数（UI 可感知并告警）——兼容保留，等价 shots.dropped */
  shotsDropped: number;
  /** 截图管线指标组（T-AC-002：enqueued/dropped/pending/pulled/analyzed/qualified/failed/ocrFailureRate） */
  shots: ShotMetrics;
  /** 拟人节奏状态组（T-AC-003：本 run 会话取定/冷却截止/今日已浏览数/参数快照） */
  rhythm: RhythmStatus;
  /** 本批次 cursor 命中跳过的已浏览详情页数（T-AC-004：断点记忆导航层过滤的可观测） */
  skippedByCursor: number;
  /** 本批次指纹命中跳过的重复截图数（T-AC-005：截图层第二道防线的可观测） */
  skippedByFingerprint: number;
  /** 线索质检闸门统计组（T-AC-006：created/updatedEvidence/dedupHits/idempotentSkips，实时口径） */
  intake: MiningIntakeStats;
}

/** 巡航截图元数据（T-AC-002 落盘存证：队列只持元数据，原图经 mining:getShotImage 按需读取） */
import type { ShotMeta, ShotAnalysisReport, ShotMetrics, ShotSourceKind, RhythmParams, RhythmStatus, ContentCursorEntry, ShotFingerprintEntry, MiningIntakeStats } from '../services/mining/types';
export type { ShotMeta, ShotAnalysisReport, ShotMetrics, ShotSourceKind, RhythmParams, RhythmStatus, ContentCursorEntry, ShotFingerprintEntry, MiningIntakeStats } from '../services/mining/types';

/**
 * 线索质检入库闸门输入（T-AC-006：渲染层判定 qualified 的评论证据唯一入库通道）
 * 渲染层 analyzeShotComments 产出的 items + 单张截图证据，一次调用完成标准化/去重/质量标签/幂等。
 */
export interface MiningIntakeInput {
  items: CommentLeadUpsertInput[];
  /** 截图证据（可空：无证据时仅做线索聚合，不入证） */
  evidence?: { base64: string; ocrText?: string };
}

/** 线索质检入库闸门结果：涉及线索（新→旧）+ 本次落盘证据 + 闸门统计 */
export interface MiningIntakeOutcome {
  /** 本次涉及的全部线索记录（含新建与命中项），供 UI 展示与证据关联 */
  records: CommentLeadRecord[];
  /** 本次成功落盘的证据记录（按 records 顺序对应线索） */
  evidence: CommentEvidence[];
  /** 闸门统计（批次级累计另经 MiningRunSummary.intake / MiningCruiseStatus.intake 透出） */
  stats: MiningIntakeStats;
}

/** 采集到的评论候选（主进程解析产出；渲染层 AI 分析后经 commentLead:upsert 入库） */
export interface MiningCandidate {
  platform: string;
  accountId?: string;
  contentRef: string;
  authorName: string;
  commentText: string;
  sourceType: 'owned' | 'public';
}

export interface MiningRunSummary {
  runId: string;
  status: 'Running' | 'Paused' | 'Done' | 'Aborted';
  collected: number;
  valid: number;
  discarded: number;
  failed: number;
  failures: { platform: string; reason: string }[];
  logs: ExecutionLogEntry[];
  /** 原始候选（未评分）；渲染层接手 AI 分析 → commentLead:upsert */
  candidates: MiningCandidate[];
  /** 截图管线指标（T-AC-002；返回时刻快照，ack 回写后经 cruiseStatus/Agent 查询取终值） */
  shots: ShotMetrics;
  /** 拟人节奏状态（T-AC-003；finally 登记冷却后取值，cooldownUntil 反映本批登记结果） */
  rhythm: RhythmStatus;
  /** 本批次 cursor 命中跳过的已浏览详情页数（T-AC-004：跨批次/次日重跑不重复浏览的度量） */
  skippedByCursor: number;
  /** 本批次指纹命中跳过的重复截图数（T-AC-005：进了队列也不重复截图的度量） */
  skippedByFingerprint: number;
  /** 线索质检闸门统计组（T-AC-006；返回时刻快照，ack 终值口径同 shots，经 cruiseStatus/Agent 查询取实时值） */
  intake: MiningIntakeStats;
}

/** 待确认互动项（L1 确认队列；私信只有确认后才会发送） */
export interface MiningPendingAction {
  commentLeadId: string;
  kind: 'reply' | 'dm';
  platform: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface MiningApi {
  getConfig(): Promise<MiningAutomationConfig>;
  saveConfig(config: MiningAutomationConfig): Promise<void>;
  /** 触发一次巡航挖掘批次（单批次互斥；前台可见执行，滚动浏览直到配额/到底/人工停止） */
  run(input: MiningRunInput): Promise<MiningRunSummary>;
  /** 巡航实时状态（批次进行中轮询展示） */
  cruiseStatus(): Promise<MiningCruiseStatus>;
  /** 拉走全部待分析截图元数据（T-AC-002 落盘存证：base64 不随队列流转，原图经 getShotImage 按需读取） */
  pullShots(): Promise<ShotMeta[]>;
  /** 按需读取截图原图（JPEG base64；文件被护栏淘汰/缺失返回空串） */
  getShotImage(shotId: string): Promise<string>;
  /** 截图分析结果回写（ack 协议：verdict/confidence/摘要 → run 指标 + jsonl 存证） */
  reportShotAnalysis(report: ShotAnalysisReport): Promise<void>;
  /**
   * 线索质检入库闸门（T-AC-006：qualified 证据唯一入库通道）。
   * 标准化昵称 + 去重（命中既有线索追加证据不新建）+ 质量标签 + 证据幂等跳过，一次调用完成。
   */
  intake(input: MiningIntakeInput): Promise<MiningIntakeOutcome>;
  /** 暂停/中止当前批次 */
  abort(): Promise<void>;
  /** 当前待确认互动队列 */
  pendingActions(): Promise<MiningPendingAction[]>;
  /** 忽略一条待确认项（不入库发送，从队列移除） */
  dismissPending(commentLeadId: string, kind: 'reply' | 'dm'): Promise<void>;
  /** 执行一轮公屏回复：按等级分流（L2 守卫全过自动发送 / L1 入确认队列 / L0 跳过） */
  runEngagement(): Promise<{
    attempted: number;
    sent: number;
    queued: number;
    skipped: number;
    failures: { platform: string; reason: string }[];
  }>;
  /** 确认发送（reply 回评 / dm 私信）；守卫全过后经执行器发送 */
  confirmSend(id: string, kind: 'reply' | 'dm', text: string): Promise<CommentLeadRecord>;
  /** 登记建联（拿到联系方式/加微后由用户标记，推进 Contacted） */
  markContacted(id: string, contact: string): Promise<CommentLeadRecord>;
  /** 抓取当前巡航执行窗截图并挂为指定线索的证据（手动截图留存） */
  captureEvidence(leadId: string): Promise<CommentEvidence>;
  /** 当前验证码人工协助现场（无验证码暂停时返回 null） */
  captchaState(): Promise<MiningCaptchaState | null>;
  /** 人工已在执行窗完成验证，请求巡航恢复（主进程复检通过后继续） */
  resolveCaptcha(): Promise<void>;
  /** 巡航自检：本地模拟搜索页/视频页/验证码，验证下钻→截图→验证码恢复全链路 */
  runSelfTest(): Promise<{ ok: boolean; report: string[] }>;
}

/* ------------------------------ Tickets 工单 ------------------------------ */

export type TicketType =
  | 'Appointment'
  | 'Reception'
  | 'Measurement'
  | 'Design'
  | 'RequirementConfirmation'
  | 'OperationalExecution';

export type TicketStatus =
  | 'Pending'
  | 'InProgress'
  | 'ToBeAppointed'
  | 'Appointed'
  | 'Arrived'
  | 'Completed'
  | 'Terminated';

export interface TicketStatusHistoryEntry {
  status: TicketStatus;
  updatedAt: string;
  updatedBy: string;
  notes?: string;
}

export interface TicketRecord {
  id: string;
  type: TicketType;
  status: TicketStatus;
  leadId: string | null;
  customerName: string;
  customerPhone: string;
  assignedTo: string;
  appointmentTime: string;
  appointmentLocation: string;
  dueDate: string;
  leadGrade: string | null;

  // workflow 核心
  statusHistory: TicketStatusHistoryEntry[];
  attachments: unknown[];
  relatedTicketIds: string[];

  // Reception 接待（老类型平铺）
  receptionSchemeConfirmed: boolean;
  receptionSchemeNotes: string;
  receptionDeepDemands: {
    style?: string;
    tileSpec?: string;
    quantity?: string;
    budget?: string;
    cycle?: string;
    specialReqs?: string;
    deliveryExpectation?: string;
    notes?: string;
    confirmed?: boolean;
    [k: string]: unknown;
  };

  // Design 设计（老类型平铺）
  designRequirements: string;
  designCycle: string;
  designFiles: {
    layoutUrl?: string;
    renderingsUrl?: string;
    detailsUrl?: string;
    renderings?: string[];
    [k: string]: unknown;
  };

  // Measurement 量尺（老类型平铺）
  measurementAddress: string;
  measurementPerson: string;
  measurementData: {
    dimensions?: string;
    floorPlanUrl?: string;
    photos?: string[];
    [k: string]: unknown;
  };

  // 其他业务字段（老类型平铺）
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;

  /** 关联的内容排期 ID（运营执行工单由 AI 规划派发时回填） */
  opsScheduleId?: string;
  /** 运营工单阶段：Publish 发布执行 / DataCollect 数据回收 */
  opsStage?: 'Publish' | 'DataCollect';

  // 兜底 JSON（不再使用，保留兼容）
  extraData: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface TicketListQuery {
  status?: TicketStatus;
  type?: TicketType;
  leadId?: string;
  /** 按到期日精确过滤（YYYY-MM-DD），用于「今日工单」 */
  dueDate?: string;
}

export interface TicketInsertInput {
  id?: string;
  type: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;

  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];

  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: TicketRecord['receptionDeepDemands'];
  designRequirements?: string;
  designCycle?: string;
  designFiles?: TicketRecord['designFiles'];
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: TicketRecord['measurementData'];

  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';

  createdAt?: string;
}

export interface TicketPatchInput {
  type?: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName?: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;

  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];

  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: TicketRecord['receptionDeepDemands'];
  designRequirements?: string;
  designCycle?: string;
  designFiles?: TicketRecord['designFiles'];
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: TicketRecord['measurementData'];

  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
}

export interface TicketAdvanceResult {
  ticket: TicketRecord;
  nextTicket: TicketRecord | null;
}

export interface TicketApi {
  list(query?: TicketListQuery): Promise<TicketRecord[]>;
  get(id: string): Promise<TicketRecord | null>;
  insert(item: TicketInsertInput): Promise<{ id: string }>;
  update(id: string, patch: TicketPatchInput): Promise<void>;
  remove(id: string): Promise<void>;
  /** 状态推进：追加 statusHistory，完成时自动生成后续工单 */
  advance(
    id: string,
    newStatus: TicketStatus,
    operator?: string,
    notes?: string,
    extraPatch?: TicketPatchInput
  ): Promise<TicketAdvanceResult>;
  clear(): Promise<void>;
  count(): Promise<number>;
}

/* ------------------------------ Contracts 合同 ------------------------------ */

/**
 * 合同状态机（唯一来源，推进守卫在主进程 contract:advance）：
 * 线性流转 Quoted→Signed→Paid→Completed；Terminated 为终态，可从任意非终态进入，
 * Completed / Terminated 均不可再推进。
 */
export type ContractStatus = 'Quoted' | 'Signed' | 'Paid' | 'Completed' | 'Terminated';

export interface ContractRecord {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: ContractStatus;
  items: string[];
  cdsDeliveryId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractInsertInput {
  id?: string;
  leadId: string;
  customerName: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
}

export interface ContractPatchInput {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
}

export interface ContractListQuery {
  status?: ContractRecord['status'];
  leadId?: string;
}

export interface ContractApi {
  list(query?: ContractListQuery): Promise<ContractRecord[]>;
  get(id: string): Promise<ContractRecord | null>;
  insert(item: ContractInsertInput): Promise<{ id: string }>;
  update(id: string, patch: ContractPatchInput): Promise<void>;
  /** 状态推进：省略 toStatus 按线性下一状态推进；渲染层仅允许显式传 'Terminated' 终止（守卫在主进程） */
  advance(id: string, toStatus?: 'Terminated', operator?: string): Promise<ContractRecord>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
}

/* ------------------------------ Channel 渠道账号 ------------------------------ */

/**
 * 采集账号平台标识（ADR-0021 采集账号域：视频号/抖音/快手/小红书/公众号）。
 * 投放配置/直投类型定义已随 v0.4 发布域下线（T-DL-003）删除。
 */
export type ChannelPlatform = OpsPlatform;

/** 采集账号会话健康状态（ADR-0021 三态） */
export type AccountStatus = 'connected' | 'unverified' | 'expired';

/**
 * 采集账号（ADR-0021 · T-AC-001）：平台登录态会话的登记记录。
 * 登录态本体在浏览器会话分区 persist:channel-<id>，数据库不存任何凭证；
 * sessionAlive = 分区会话在本进程已建立（主进程 list 出口下发）。
 */
export interface CollectorAccount {
  id: string;
  platform: ChannelPlatform;
  name: string;
  status: AccountStatus;
  /** 最近一次会话健康检查时间（null = 从未检查） */
  lastChecked?: string | null;
  /** partition 会话存在性（本机已建立过登录会话） */
  sessionAlive?: boolean;
  /** 参与巡航开关（T-AC-010）：停用账号不参与 start_cruise 自动选号；缺省 true */
  enabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** 保存入参（无凭证字段：登录态经扫码登录写入浏览器会话分区） */
export interface CollectorAccountInput {
  id?: string;
  platform: ChannelPlatform;
  name: string;
}

/**
 * 采集账号 API（ADR-0021 T-AC-001）：账号 CRUD 与登录窗口管理。
 * channel.account* 通道随发布语义退场，改道 accounts.*；
 * 发布/凭证/连接测试通道已随发布域下线（T-DL-003）。
 */
export interface AccountsApi {
  /** 采集账号列表（含会话健康度：status/lastChecked/sessionAlive） */
  list(): Promise<CollectorAccount[]>;
  /** 新增 / 更新采集账号 */
  save(input: CollectorAccountInput): Promise<{ id: string }>;
  remove(id: string): Promise<void>;
  /** 参与巡航开关（T-AC-010）：启用/停用账号（不影响登录态健康度） */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** 账号登录会话 —— 浏览器窗口扫码 + Cookie 持久化（采集执行窗复用） */
  openLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  closeLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  listOpenLoginWindows(): Promise<Array<{ accountId: string; platform: string }>>;
}

/* ------------------------------ 封面图（OP-30 文章投放配图） ------------------------------ */

/**
 * AI 封面图生成（主进程文生图服务 → 落盘 userData/cover/）。
 * 失败返回 ok:false（不抛错），投放脚本无封面时降级为纯文字填充。
 */
export interface CoverImageApi {
  /**
   * 按文章标题生成封面图，返回本地文件路径。
   * @param title 文章标题（驱动画面主题）
   * @param platformLabel 渠道中文名（驱动画面风格，如「微信公众号」）
   */
  generate(
    title: string,
    platformLabel: string
  ): Promise<{ ok: boolean; message: string; path?: string }>;
}

/** 系统级消息通知（工单提醒等） */
export interface NotifyApi {
  /** 推送一条系统通知；浏览器环境下降级为 no-op */
  push(options: { title: string; body: string }): Promise<boolean>;
}

export interface BridgeApi {
  /** 渲染层环境标识：true = 运行在 Electron 桌面端 */
  readonly isElectron: boolean;
  getAppInfo(): Promise<AppInfo>;
  /** 数据生命周期（T-07-005，ADR-0016）：到期清点与确认后清理 */
  readonly lifecycle: {
    preview(): Promise<{
      cutoffs: { raw: string; digest: string; session: string; audit: string };
      counts: {
        rawLogs: number; evidenceRows: number; evidenceFiles: number;
        digests: number; sessions: number; checkpoints: number; audit: number;
      };
      totalRows: number; totalFiles: number;
    }>;
    purge(): Promise<{
      counts: {
        rawLogs: number; evidenceRows: number; evidenceFiles: number;
        digests: number; sessions: number; checkpoints: number; audit: number;
      };
      deletedFiles: string[];
      purgedAt: string;
    }>;
  };
  /** T-07-007 统一审计追踪（ADR-0018）：执行链查询（只读） */
  readonly audit: {
    query(query?: {
      entityType?: string;
      entityId?: string;
      operationId?: string;
      action?: string;
      from?: string;
      to?: string;
      limit?: number;
    }): Promise<Array<{
      id: string; ts: string;
      actor: string; entry: string; action: string;
      entityType: string; entityId: string;
      operationId: string; confirmId: string;
      beforeSummary: Record<string, unknown>; afterSummary: Record<string, unknown>;
      result: string; errorCode: string;
    }>>;
  };
  /** T-07-008 备份与恢复（ADR-0019）：清点 + 恢复（主进程确认卡二次确认） */
  readonly backup: {
    list(): Promise<Array<{ file: string; kind: string; bytes: number; createdAt: string }>>;
    restore(file: string): Promise<{
      cancelled?: boolean;
      restoredFrom?: string;
      brokenFile?: string;
      migratedToVersion?: number;
    }>;
  };
  readonly store: StoreApi;
  readonly secure: SecureStoreApi;
  readonly notify: NotifyApi;
  readonly window: WindowApi;
  readonly dialog: DialogApi;
  readonly fs: FsApi;
  readonly shell: ShellApi;
  readonly browser: BrowserApi;
  readonly embedHost: EmbedHostApi;
  /** 浏览器控制标准接口（内容获取 / 操作 / 巡视） */
  readonly browserctl: BrowserControlApi;
  readonly b2b: B2bApi;
  /** B2B V3：网站池 */
  readonly b2bSites: B2bSitesApi;
  /** B2B V3：浏览日志 */
  readonly b2bBlog: B2bBlogApi;
  /** B2B V3：自主巡航会话 */
  readonly b2bSession: B2bSessionApi;
  /** B2B V3：巡航恢复决策（ADR-0014：恢复是用户显式决策） */
  readonly b2bCruiseRecovery: B2bRecoveryApi;
  readonly llm: LlmApi;
  readonly ocr: OcrApi;
  readonly lead: LeadApi;
  readonly ticket: TicketApi;
  readonly contract: ContractApi;
  readonly accounts: AccountsApi;
  readonly cover: CoverImageApi;
  readonly commentLead: CommentLeadApi;
  readonly commentEvidence: CommentEvidenceApi;
  readonly followup: FollowUpApi;
  readonly mining: MiningApi;
  /** 监听主进程广播，返回取消订阅函数 */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}
