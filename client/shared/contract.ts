/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约。
 * 该文件只允许包含类型（编译后为空模块），禁止引入任何运行时依赖。
 */

/**
 * 评论采集 RPA 契约（v1.0，ADR-0026~0032）：从纯逻辑包 re-export 类型（type-only，编译后为空）。
 * 类型所有权在 @zhike/comment-rpa，此处 re-export 仅为保持渲染层 import 路径稳定。
 * 同时 import type 供本文件 RpaApi 接口内联引用（type-only 不违反"只含类型"约束）。
 */
import type {
  RpaRunSummary as _RpaRunSummary,
  GradedComment as _GradedComment,
  CommentQuery as _CommentQuery,
  ReviewOutcome as _ReviewOutcome,
} from '../../packages/comment-rpa/src/types';

// 本文件内 RpaApi 用短别名，避免长前缀
type RpaRunSummary = _RpaRunSummary;
type GradedComment = _GradedComment;
type RpaCommentQuery = _CommentQuery;
type RpaReviewOutcome = _ReviewOutcome;

export type {
  IntentGrade as RpaIntentGrade,
  RpaRunSummary,
  GradedComment,
  CommentQuery as RpaCommentQuery,
  ReviewOutcome as RpaReviewOutcome,
} from '../../packages/comment-rpa/src/types';

/**
 * v11 零密钥化：LLM Provider/Request/Response 类型已随设置页与 llm 服务删除。
 * AI 能力统一由 WorkBuddy 承载（经 MCP 操控客户端），客户端不再内置模型调用。
 */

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

/* ------------------------------ Ops 线上运营 ------------------------------ */

/**
 * 运营平台标识（视频号/抖音/快手/小红书/公众号；collector_accounts 平台枚举沿用）。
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

/* ---------------- v17.6 线索跟进策略（结构化剧本） ---------------- */

/** v17.7 策略步骤执行状态：pending(默认) / done(已完成) / skipped(已跳过) */
export type StepExecutionStatus = 'pending' | 'done' | 'skipped';

/** 策略分阶段节奏的一步（相对时点 + 渠道 + 动作 + 可直接发送的话术 + 该步目标） */
export interface FollowUpStep {
  at: string;
  channel: string;
  action: string;
  script: string;
  goal: string;
  /** v17.7 执行状态（可选；缺省视为 pending） */
  status?: StepExecutionStatus;
  /** v17.7 完成/跳过时间 ISO；空=未执行 */
  doneAt?: string;
  /** v17.7 执行结果/实际话术/客户反馈 */
  result?: string;
  /** v17.7 执行人：'user'(前端勾选) / 'workbuddy'(MCP 回填) */
  operator?: string;
}

/**
 * WorkBuddy 采集分析线索时一并生成的跟进策略（JSON 序列化存 TEXT 列）。
 * intentLevel 与 CRM grade 正交，不可混用；nextAt 仅为建议展示，真正排期走 add_followup。
 */
export interface FollowUpStrategy {
  version: 1;
  intentLevel: 'high' | 'medium' | 'low';
  intentScore: number;
  rationale: string;
  channels: string[];
  entryHook: string;
  steps: FollowUpStep[];
  nextAction: string;
  nextAt: string;
  generatedAt: string;
  generatedBy: string;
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
  /** v17.6 跟进策略（WorkBuddy 采集分析时生成；无策略为 null） */
  followUpStrategy?: FollowUpStrategy | null;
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
  /** v17.6 跟进策略（采集分析时一并提交） */
  followUpStrategy?: FollowUpStrategy | null;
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
  /** v17.6 跟进策略整体写入（结构化剧本，null 表示清空） */
  followUpStrategy?: FollowUpStrategy | null;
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
  /** v17.6 跟进策略（采集分析时一并生成；无策略为 null） */
  followUpStrategy: FollowUpStrategy | null;
  stage: CommentLeadStage;
  importedLeadId: string | null;
  /** 行级溯源：该条评论对应的 dataset 行 id（P14+，可空=旧数据/未带） */
  datasetId: string | null;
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
  /** v17.6 跟进策略（采集分析时一并提交） */
  followUpStrategy?: FollowUpStrategy | null;
  /** 平台用户 id（可空：OCR 场景缺省；质检闸门去重键优先用它，T-AC-006） */
  platformUserId?: string | null;
  /** 行级溯源：该条评论对应的 dataset 行 id（P14+，trace 精确回填用） */
  datasetId?: string | null;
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

/* ------------------------------ 截图证据（线索域共用） ------------------------------ */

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

/* ------------------------------ 评论采集 RPA (v1.0) ------------------------------ */

/**
 * 评论采集 RPA 数据链 API（复核 + 批次历史 + 留存清理，全程无大模型）。
 * 采集执行通道 = 用户本地 Chrome + MV3 扩展（B 阶段接入）；本接口只承载采集产物的人工复核链。
 */
export interface RpaApi {
  /** 查询结构化评论（复核工作台） */
  comments(query?: RpaCommentQuery): Promise<GradedComment[]>;
  /** 批次列表（capture_run） */
  runs(limit?: number): Promise<RpaRunSummary[]>;
  /** 复核：批量通过（标为已通过，转线索由 commentLead 闸门承担） */
  approve(ids: string[]): Promise<RpaReviewOutcome>;
  /** 复核：批量忽略 */
  ignore(ids: string[]): Promise<RpaReviewOutcome>;
  /** 合规：按留存期清理（天数可配，返回删除数与截止日） */
  purge(days?: number): Promise<{ deleted: number; cutoff: string }>;
}

/* ------------------------------ 采集执行台（v2026-12） ------------------------------ */

/**
 * 采集执行台数据链 API（任务 + 采集产物 + 全链溯源，全程只读）。
 * 分工：DTC 只采集 + 存储 + 打标；线索由 WorkBuddy（外部 AI Agent）分析写入。
 * IPC 直转 collect facade（taskList/taskStatus/ruleList/datasetList/trace），零新逻辑。
 */
export interface CollectTask {
  id: string;
  ruleId: string;
  status: 'Pending' | 'Running' | 'Paused' | 'Done' | 'Failed';
  total: number;
  done: number;
  failed: number;
  /** 累计提取条数（去重前，v15+） */
  collected: number;
  /** 累计去重跳过条数（v15+） */
  skipped: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface CollectTaskItem {
  taskId: string;
  url: string;
  seq: number;
  status: 'pending' | 'ok' | 'failed' | 'skipped';
  attempts: number;
  error: string | null;
  capturedAt: string | null;
}

export interface CollectRuleSummary {
  id: string;
  name: string;
  version: number;
  startUrls: string[];
  fields: number;
  updatedAt: string;
}

export interface CollectDatasetRecord {
  id: string;
  taskId: string;
  ruleId: string;
  url: string;
  record: Record<string, unknown>;
  capturedAt: string;
}

export interface CollectTraceResult {
  entry: 'lead' | 'task' | 'dataset';
  found: boolean;
  /** 采集通道判定：extension-engine=扩展引擎（dataset 链）/ rpa-or-api=RPA·API 通道（capture_run 链）/ unknown */
  channel: 'extension-engine' | 'rpa-or-api' | 'unknown';
  note?: string;
  commentLeads: Array<{
    id: string; platform: string; contentRef: string; sourceType: string; authorName: string;
    commentText: string; stage: string; intentScore: number; importedLeadId: string | null;
    /** v17.6 跟进策略（溯源项内点击展开查看；无策略为 null） */
    followUpStrategy?: FollowUpStrategy | null;
    firstSeenAt: string; lastSeenAt: string;
  }>;
  crmLead: { id: string; name: string; source: string; status: string; grade: string; createdAt: string } | null;
  datasetRows: Array<{ id: string; taskId: string; ruleId: string; url: string; record: Record<string, unknown>; capturedAt: string }>;
  captureRun: { id: string; platform: string; keywordSummary: string | null; status: string; collected: number; startedAt: string; finishedAt: string | null } | null;
  chains: Array<{
    task: CollectTask;
    rule: { id: string; name: string; version: number; startUrls: string[]; updatedAt: string } | null;
    items: CollectTaskItem[];
    datasetCount: number;
  }>;
  audit: Array<{
    id: string; runId: string; at: string; event: string; platform: string; scriptVersion: string; detail: string;
  }>;
}

export interface CollectApi {
  /** 采集任务列表（新任务在前） */
  tasks(limit?: number): Promise<CollectTask[]>;
  /** 任务详情（任务行 + 条目明细，断点续采进度） */
  taskStatus(taskId: string): Promise<{ task: CollectTask; items: CollectTaskItem[] }>;
  /** 规则摘要列表（执行台显示规则名 + 版本） */
  rules(): Promise<CollectRuleSummary[]>;
  /** 采集产物查询（可按 taskId 过滤） */
  dataset(query?: { taskId?: string; limit?: number }): Promise<{ count: number; records: CollectDatasetRecord[] }>;
  /** 全链溯源：线索/任务/采集记录 三选一 → 任务链 → 规则版本 → 审计事件 */
  trace(input: { leadId?: string; taskId?: string; datasetId?: string }): Promise<CollectTraceResult>;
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
  readonly lead: LeadApi;
  readonly ticket: TicketApi;
  readonly contract: ContractApi;
  readonly cover: CoverImageApi;
  readonly commentLead: CommentLeadApi;
  /** 评论采集 RPA（只读 · 固定路径 · 零大模型） */
  readonly rpa: RpaApi;
  /** 采集执行台（任务 + 采集产物 + 全链溯源，只读） */
  readonly collect: CollectApi;
  /** 监听主进程广播，返回取消订阅函数 */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}
