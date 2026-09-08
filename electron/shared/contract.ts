/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约。
 * 该文件只允许包含类型（编译后为空模块），禁止引入任何运行时依赖。
 */

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export type LLMProviderId = 'gemini' | 'openai' | 'deepseek' | 'custom';

export interface LLMRequest {
  provider: LLMProviderId;
  apiKey: string;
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
}

export interface ShellApi {
  openExternal(url: string): Promise<void>;
  showItemInFolder(path: string): Promise<void>;
}

export interface BrowserApi {
  /** 内置浏览器窗口打开第三方页面（凭证获取 / 平台发布页） */
  open(url: string, title?: string): Promise<void>;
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

export type OpsPlatform = 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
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
  publishedAt?: string | null;
  /** 投放后在平台侧的作品/文章链接（直投自动回填 / 半自动人工粘贴） */
  publishedUrl?: string | null;
  /** 承接本次投放的渠道账号 */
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

  /** 执行日志 */
  ticketLogList(limit?: number): Promise<OpsTicketLog[]>;
  ticketLogAdd(title: string, platform: OpsPlatform): Promise<void>;
  ticketLogClear(): Promise<void>;

  /** 调试：返回数据库文件路径 */
  dbPath(): Promise<string>;
}

/* ------------------------------ Channel 渠道集成 ------------------------------ */

/** 支持投放配置的渠道（含规划中的小红书 / 快手） */
export type ChannelPlatform = OpsPlatform | 'RedNote' | 'Kuaishou';

/** 投放分级：api = 官方接口直投；semi-auto = 半自动发布包 */
export type ChannelAccountMode = 'api' | 'semi-auto';

export type ChannelAccountStatus = 'unverified' | 'connected' | 'expired' | 'disabled';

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
}

export interface ChannelPublishResult {
  ok: boolean;
  message: string;
  /** 发布成功后的作品链接（平台异步审核时可能为空） */
  url?: string;
  /** 平台发布任务 id，用于后续查询状态 */
  publishId?: string;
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
  /** 凭证字段（纯半自动渠道为空） */
  fields: CredentialFieldSchema[];
  /** 获取凭证的入口（内置浏览器打开），纯半自动渠道无需 */
  credentialHelp?: { url: string; hint?: string };
  /** 半自动发布包：平台发布页地址 + 操作步骤 */
  manualEntry: { url: string; steps: string[] };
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
  /** 直投（仅 api 模式账号）；semi-auto 模式返回错误提示走发布包 */
  publish(id: string, payload: ChannelPublishPayload): Promise<ChannelPublishResult>;
}

export interface BridgeApi {
  /** 渲染层环境标识：true = 运行在 Electron 桌面端 */
  readonly isElectron: boolean;
  getAppInfo(): Promise<AppInfo>;
  readonly store: StoreApi;
  readonly window: WindowApi;
  readonly dialog: DialogApi;
  readonly fs: FsApi;
  readonly shell: ShellApi;
  readonly browser: BrowserApi;
  readonly llm: LlmApi;
  readonly ocr: OcrApi;
  readonly ops: OpsApi;
  readonly channel: ChannelApi;
  /** 监听主进程广播，返回取消订阅函数 */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}
