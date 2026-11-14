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

export type OpsPlatform = 'TikTok' | 'WeChatChannels' | 'OfficialAccount' | 'RedNote' | 'Kuaishou';
export type OpsContentType = 'Video' | 'Article' | 'Campaign';
export type OpsStatus = 'Planned' | 'Published';

export interface OpsScheduleItem {
  id: string;
  date: string;
  platform: OpsPlatform;
  title: string;
  type: OpsContentType;
  status: OpsStatus;
  time?: string | null;
  content?: string | null;
  exposure?: number;
  clicks?: number;
  leadsCaptured?: number;
  /** @deprecated v0.3 起停写：发布明细真值在 publish_records，仅保留兼容读取 */
  publishedAt?: string | null;
  /** @deprecated v0.3 起停写：发布明细真值在 publish_records，仅保留兼容读取 */
  publishedUrl?: string | null;
  /** @deprecated v0.3 起停写：发布明细真值在 publish_records，仅保留兼容读取 */
  channelAccountId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface OpsScheduleQuery {
  fromDate?: string;
  toDate?: string;
  status?: OpsStatus;
  platform?: OpsPlatform;
}

export interface OpsContentPlan {
  platform: OpsPlatform;
  weeklyTarget: number;
  directions: string[];
  updatedAt?: string;
}

export interface OpsPlanTopic {
  title: string;
  category: string;
  reason: string;
  suggestedTime: string;
}

export interface OpsPlatformPlan {
  platform: OpsPlatform;
  weeklyTarget: number;
  topics: OpsPlanTopic[];
}

export interface OpsPlan {
  weekStart: string;
  theme: string;
  themeDescription: string;
  platformPlans: OpsPlatformPlan[];
  generatedAt: string;
  basedOnReview: boolean;
}

export interface OpsTicketLog {
  id: string;
  title: string;
  platform: OpsPlatform;
  at: string;
}

export interface OpsApi {
  /** 排期 CRUD */
  scheduleList(query?: OpsScheduleQuery): Promise<OpsScheduleItem[]>;
  scheduleGet(id: string): Promise<OpsScheduleItem | null>;
  scheduleAdd(item: Omit<OpsScheduleItem, 'createdAt' | 'updatedAt'>): Promise<{ id: string }>;
  scheduleUpdate(id: string, patch: Partial<OpsScheduleItem>): Promise<void>;
  scheduleRemove(id: string): Promise<void>;
  scheduleClear(): Promise<void>;

  /** 平台目标 */
  planList(): Promise<OpsContentPlan[]>;
  planUpdate(platform: OpsPlatform, patch: Partial<OpsContentPlan>): Promise<void>;

  /** AI 飞轮计划 */
  opsPlanGet(weekStart: string): Promise<OpsPlan | null>;
  opsPlanSave(plan: OpsPlan): Promise<void>;
  /** 清空 AI 飞轮计划（「清空数据」时同步清理，避免脏数据复活） */
  opsPlanClear(): Promise<void>;

  /** 执行日志 */
  ticketLogList(limit?: number): Promise<OpsTicketLog[]>;
  ticketLogAdd(title: string, platform: OpsPlatform): Promise<void>;
  ticketLogClear(): Promise<void>;

  /** 调试：返回数据库文件路径 */
  dbPath(): Promise<string>;
}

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

/** 执行轨迹动作（execution_log 条目，主进程统一追加，渲染层只读） */
export type ExecutionAction = 'collect' | 'analyze' | 'reply' | 'dm' | 'advance' | 'error' | 'pause' | 'dedup';

export interface ExecutionLogEntry {
  at: string;
  action: ExecutionAction;
  detail: string;
  result?: string;
}

/** 评论线索完整记录（主进程下发，JSON 字段已反序列化） */
export interface CommentLeadRecord {
  id: string;
  platform: string;
  channelAccountId: string | null;
  contentRef: string;
  sourceType: 'owned' | 'public';
  authorName: string;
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
}

export interface CommentLeadQuery {
  stage?: CommentLeadStage;
  platform?: string;
  sourceType?: 'owned' | 'public';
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
  logEntry?: ExecutionLogEntry;
}

export interface CommentLeadStats {
  stageCounts: Record<CommentLeadStage, number>;
  platformCounts: Record<string, number>;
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
  /** 附件截图：base64 写盘并入库（source=cruise 由管线自动挂，manual 由用户手动挂） */
  attach(
    leadId: string,
    base64: string,
    opts?: { ocrText?: string; source?: EvidenceSource; platform?: string }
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
  /** 每轮滚动后停顿毫秒区间（模拟人工节奏，默认 [1200, 2600]） */
  scrollPauseMs?: [number, number];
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
  running: boolean;
  phase: 'idle' | 'loading' | 'cruising' | 'drilling' | 'captcha' | 'analyzing' | 'done' | 'aborted';
  detail: string;
  targetsDone: number;
  targetsTotal: number;
  collected: number;
  qualified: number;
  failed: number;
  /** 待分析截图数（渲染层拉走后走 OCR + AI） */
  shotsPending: number;
  /** 本批次因队列超限丢弃的截图数（UI 可感知并告警） */
  shotsDropped: number;
}

/** 巡航截图（压缩 JPEG base64；渲染层拉走后本地 OCR + AI 意向分析） */
export interface MiningShot {
  id: string;
  platform: string;
  /** 截图时所在页面 URL */
  url: string;
  base64: string;
  at: string;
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
  /** 拉走全部待分析截图（截图 → 本地 OCR → AI 意向分析 → 入库） */
  pullShots(): Promise<MiningShot[]>;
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

/* ------------------------------ Channel 渠道集成 ------------------------------ */

/** 支持投放配置的渠道（含规划中的小红书 / 快手） */
export type ChannelPlatform = OpsPlatform | 'RedNote' | 'Kuaishou';

/** 投放分级：api = 官方接口直投；semi-auto = 半自动发布包 */
export type ChannelAccountMode = 'api' | 'semi-auto';

export type ChannelAccountStatus = 'unverified' | 'connected' | 'expired' | 'disabled';

/** OP-26 会话快照：账号浏览器数据（Cookie）监控视图 */
export interface ChannelSessionSnapshot {
  accountId: string;
  platform: string;
  /** partition 内 Cookie 总数 */
  cookieCount: number;
  /** 平台登录域命中的 Cookie 数（0 = 无会话数据） */
  domainCookieCount: number;
  /** 最早过期时间（null = 存在会话级 Cookie） */
  earliestExpiry: string | null;
  /** 距最早过期毫秒数 */
  expiresInMs: number | null;
  verdict: 'none' | 'present';
  checkedAt: string;
}

/** 渠道账号（渲染层视角：凭证已掩码） */
export interface ChannelAccount {
  id: string;
  platform: ChannelPlatform;
  name: string;
  mode: ChannelAccountMode;
  /** 凭证预览（掩码），键与该渠道的凭证 schema 对齐 */
  credentialPreview: Record<string, string>;
  status: ChannelAccountStatus;
  lastChecked?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** 保存入参：明文凭证仅在保存这一次传输 */
export interface ChannelAccountInput {
  id?: string;
  platform: ChannelPlatform;
  name: string;
  mode: ChannelAccountMode;
  credentials: Record<string, string>;
}

export interface ChannelTestResult {
  ok: boolean;
  message: string;
}

/** 直投内容载荷（文章类） */
export interface ChannelPublishPayload {
  title: string;
  /** 摘要（公众号 digest） */
  digest?: string;
  /** 正文 markdown（主进程转 HTML） */
  contentMd?: string;
  author?: string;
  /** 视频本地路径（短视频渠道用） */
  videoPath?: string;
  /** 封面图本地路径（可选） */
  coverPath?: string;
}

export interface ChannelPublishResult {
  ok: boolean;
  message: string;
  /** 投放路径：api = 直投 / semi-auto = 半自动指引（缺省视同 api，向后兼容） */
  mode?: ChannelAccountMode;
  /** 发布成功后的作品链接（平台异步审核时可能为空） */
  url?: string;
  /** 平台发布任务 id，用于后续查询状态 */
  publishId?: string;
  /** 公众号草稿箱 media_id（直投到草稿箱模式下返回） */
  draftMediaId?: string;
  /** 半自动指引：平台发布页地址（mode='semi-auto' 时下发） */
  publishUrl?: string;
  /** 半自动指引：操作步骤（descriptor.manualEntry.steps） */
  steps?: string[];
}

/* ------------------------ 渠道装配（adapter descriptor） ------------------------ */

/** 渠道能力声明：UI 分流与主进程调用都读它，不再硬编码平台名 */
export interface ChannelCapabilities {
  /** 是否开放 API 直投（L1） */
  apiPublish: boolean;
  /** 发布后能否取回作品链接 */
  urlRetrievable: boolean;
  /** 支持的内容形态：article=图文 / video=视频 */
  contentKinds: Array<'article' | 'video'>;
}

/** 凭证字段声明：投放中心的配置表单按它自动渲染 */
export interface CredentialFieldSchema {
  key: string;
  label: string;
  placeholder: string;
  /** 敏感字段（保存后掩码回显） */
  secret?: boolean;
}

/**
 * 渠道自描述 —— 渠道知识的唯一事实来源（主进程 adapter 声明，IPC 下发渲染层）。
 * 新增渠道 = 新增一个 adapter 文件 + 注册一行，UI 与调用链零改动。
 */
export interface ChannelDescriptor {
  platform: ChannelPlatform;
  label: string;
  /** 投放分级：L1 官方直投 / L2 受限直投（需资质）/ L3 半自动 */
  tier: 'L1' | 'L2' | 'L3';
  tierDesc: string;
  capabilities: ChannelCapabilities;
  /** 可选投放模式 */
  modes: ChannelAccountMode[];
  defaultMode: ChannelAccountMode;
  /** API 凭证字段（纯半自动渠道为空） */
  fields: CredentialFieldSchema[];
  /** CDP 登录字段（账号密码 / 手机号验证码 —— 所有渠道都可能需要） */
  loginFields?: CredentialFieldSchema[];
  /** 获取凭证的入口与配置指引，纯半自动渠道无需 */
  credentialHelp?: {
    url: string;
    hint?: string;
    /** 详细配置步骤（按顺序展示） */
    setupSteps?: string[];
    /** IP 白名单等额外注意事项 */
    ipWhitelistHint?: string;
  };
  /** 半自动发布包：平台发布页地址 + 操作步骤 */
  manualEntry: { url: string; steps: string[] };
  /**
   * 浏览器登录入口 + 登录成功判定 —— 供 BrowserView 登录会话使用。
   * API 型渠道（公众号、快手）不需要，它们走凭证 testConnection。
   * 浏览器型渠道（视频号、小红书、抖音）必须声明这两项。
   */
  loginUrl?: string;
  loginSuccess?: {
    /** URL 命中即判已登录（如跳转回首页、带特定 query） */
    urlPattern?: string;
    /** DOM 选择器出现即判已登录（如"我的"、头像元素） */
    selector?: string;
  };
}

/* ------------------------ 发布记录（一个问题 × 一个渠道 × 一次投放） ------------------------ */

/**
 * OP-25 半自动工作流状态机：
 *   Pending（已登记未执行）→ DraftSaved（脚本已入平台草稿箱，待人工审批发布）
 *   → Published | Failed。WaitingLogin（等待扫码）是执行过程态，不落库，在工单/弹窗体现。
 */
export type PublishRecordStatus = 'Pending' | 'DraftSaved' | 'Published' | 'Failed';

/**
 * 发布记录 —— 发布明细唯一真值。
 * 自 v0.3 起多渠道发布明细只落本表；schedule_items 的投放置放列
 * （publishedAt / publishedUrl / channelAccountId）停写，仅保留兼容读取。
 */
export interface PublishRecord {
  id: string;
  /** 关联排期任务（一个问题） */
  scheduleItemId: string;
  platform: ChannelPlatform;
  /** 承接账号（半自动未选账号时为空） */
  channelAccountId?: string | null;
  mode: ChannelAccountMode;
  status: PublishRecordStatus;
  publishedAt?: string | null;
  publishedUrl?: string | null;
  /** 失败原因（Failed 时有值） */
  failReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 登记一次投放动作（append-only：每次投放插入新行，状态从 Pending 起步） */
export interface PublishRecordStartInput {
  id: string;
  scheduleItemId: string;
  platform: ChannelPlatform;
  channelAccountId?: string | null;
  mode: ChannelAccountMode;
}

/** 状态推进入参：Pending → DraftSaved → Published | Failed（主进程守卫白名单） */
export interface PublishRecordAdvanceInput {
  status: Exclude<PublishRecordStatus, 'Pending'>;
  publishedAt?: string;
  publishedUrl?: string;
  failReason?: string;
}

export interface ChannelApi {
  /** 渠道自描述列表（注册表下发，驱动渲染层全部 UI） */
  describeAll(): Promise<ChannelDescriptor[]>;
  /** 渠道账号列表（凭证掩码化，不含明文） */
  accountList(): Promise<ChannelAccount[]>;
  /** 新增 / 更新渠道账号（明文凭证只在本次入参） */
  accountSave(input: ChannelAccountInput): Promise<{ id: string }>;
  accountRemove(id: string): Promise<void>;
  /** 连接测试：L1 实调平台接口；L3 校验配置完整性 */
  testConnection(id: string): Promise<ChannelTestResult>;
  /**
   * 登录测试（每个账号都有的统一入口，按 mode 自动分流）：
   *   api 模式 → 实调平台凭证
   *   semi-auto 模式 → 弹 BrowserView 等用户扫码 + 自动轮询登录态
   */
  testLogin(id: string): Promise<{
    ok: boolean;
    message: string;
    browserOpened?: boolean;
    currentUrl?: string;
  }>;
  /**
   * OP-26 会话监控：账号浏览器数据（Cookie）快照——数量 / 域命中 / 最早过期。
   * 无窗口零打扰；verdict=none 表示无会话数据（登录态必然失效）。
   */
  sessionSnapshot(accountId: string): Promise<ChannelSessionSnapshot>;
  /** OP-26 会话监控：隐形窗口深度探测登录态（有效→connected / 失效→expired + 清残留） */
  sessionProbe(accountId: string): Promise<{ ok: boolean; loggedIn: boolean; message: string }>;
  /** OP-26 会话维护：清理该账号浏览器会话数据（下次扫码干净起步） */
  sessionClear(accountId: string): Promise<{ ok: boolean; message: string }>;
  /**
   * OP-24 渠道发布脚本 · 第一步：幂等登录（Cookie 复用 / 扫码）
   * + 按渠道脚本仿人工填充内容（不发送，防风控）。未训练渠道返回提示回落手动发布包。
   */
  browserPublishFill(
    accountId: string,
    payload: ChannelPublishPayload
  ): Promise<{ ok: boolean; message: string; readyToSend?: boolean }>;
  /** OP-24 渠道发布脚本 · 第二步：触发发送；平台安全确认由用户在窗口内完成 */
  browserPublishSend(accountId: string): Promise<{ ok: boolean; message: string; url?: string }>;
  /** 直投（仅 api 模式账号）；semi-auto 模式返回错误提示走发布包 */
  publish(id: string, payload: ChannelPublishPayload): Promise<ChannelPublishResult>;
  /** 浏览器登录会话 —— 内嵌 BrowserView + Cookie 持久化 */
  openLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  closeLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  checkLoginStatus(id: string): Promise<{ loggedIn: boolean; currentUrl?: string; reason?: string }>;
  listOpenLoginWindows(): Promise<Array<{ accountId: string; platform: string }>>;
  /* 发布记录（publish_records 真值表，多渠道发布明细） */
  /** 发布记录列表（可按排期任务过滤，createdAt 倒序） */
  publishRecordList(itemId?: string): Promise<PublishRecord[]>;
  /** 清空全部发布记录（OP-25 测试数据清理，投放中心显式触发 + 二次确认） */
  publishRecordClear(): Promise<void>;
  /** 登记一次投放动作（append-only 插入，状态从 Pending 起步） */
  publishRecordStart(input: PublishRecordStartInput): Promise<{ id: string }>;
  /** 状态推进（仅 Pending → Published | Failed；非法推进由主进程抛错拒绝） */
  publishRecordAdvance(
    id: string,
    patch: PublishRecordAdvanceInput
  ): Promise<PublishRecord>;
  /** 删除某排期任务名下的全部发布记录（删除排期时级联清理，避免投放中心出现孤儿分组） */
  publishRecordRemoveByItem(scheduleItemId: string): Promise<void>;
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
  readonly ops: OpsApi;
  readonly lead: LeadApi;
  readonly ticket: TicketApi;
  readonly contract: ContractApi;
  readonly channel: ChannelApi;
  readonly cover: CoverImageApi;
  readonly commentLead: CommentLeadApi;
  readonly commentEvidence: CommentEvidenceApi;
  readonly followup: FollowUpApi;
  readonly mining: MiningApi;
  /** 监听主进程广播，返回取消订阅函数 */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}
