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

/* ------------------------------ Leads 线索 ------------------------------ */

export type LeadStatus = 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
export type LeadGrade = 'A' | 'B' | 'C';

export interface LeadFollowUpEntry {
  date: string;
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
}

/**
 * 线索管理（持久化在 SQLite）
 * 渲染层所有读写走 BridgeApi.lead，不直接操作 store
 */
export interface LeadApi {
  /** 查询列表，支持状态 / 来源 / 关键词过滤 */
  list(query?: LeadListQuery): Promise<LeadRecord[]>;
  get(id: string): Promise<LeadRecord | null>;
  /** 新增单条（id 冲突时 UPDATE 基础字段） */
  upsert(item: LeadInsertInput): Promise<{ id: string }>;
  /** 批量新增（INSERT OR IGNORE，不覆盖已存在） */
  batchInsert(items: LeadInsertInput[]): Promise<string[]>;
  update(id: string, patch: LeadPatchInput): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
}

/* ------------------------------ Tickets 工单 ------------------------------ */

export type TicketType =
  | 'LeadFollowUp'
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
  excludeLeadFollowUp?: boolean;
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

export interface ContractRecord {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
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
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items?: string[];
  cdsDeliveryId?: string | null;
}

export interface ContractPatchInput {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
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
  /** API 凭证字段（纯半自动渠道为空） */
  fields: CredentialFieldSchema[];
  /** CDP 登录字段（账号密码 / 手机号验证码 —— 所有渠道都可能需要） */
  loginFields?: CredentialFieldSchema[];
  /** 获取凭证的入口（内置浏览器打开），纯半自动渠道无需 */
  credentialHelp?: { url: string; hint?: string };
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
  /** 直投（仅 api 模式账号）；semi-auto 模式返回错误提示走发布包 */
  publish(id: string, payload: ChannelPublishPayload): Promise<ChannelPublishResult>;
  /** 浏览器登录会话 —— 内嵌 BrowserView + Cookie 持久化 */
  openLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  closeLoginWindow(id: string): Promise<{ ok: boolean; message: string }>;
  checkLoginStatus(id: string): Promise<{ loggedIn: boolean; currentUrl?: string; reason?: string }>;
  listOpenLoginWindows(): Promise<Array<{ accountId: string; platform: string }>>;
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
  readonly store: StoreApi;
  readonly secure: SecureStoreApi;
  readonly notify: NotifyApi;
  readonly window: WindowApi;
  readonly dialog: DialogApi;
  readonly fs: FsApi;
  readonly shell: ShellApi;
  readonly browser: BrowserApi;
  readonly llm: LlmApi;
  readonly ocr: OcrApi;
  readonly ops: OpsApi;
  readonly lead: LeadApi;
  readonly ticket: TicketApi;
  readonly contract: ContractApi;
  readonly channel: ChannelApi;
  /** 监听主进程广播，返回取消订阅函数 */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}
