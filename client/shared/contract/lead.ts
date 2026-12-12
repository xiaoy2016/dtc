/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 线索域（leads 表 + FR-E8 质量 + FR-E9 去重）。
 */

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

/* ------------------------------ Leads 线索 ------------------------------ */

export type LeadStatus = 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
export type LeadGrade = 'A' | 'B' | 'C';

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const LEAD_STATUS = ['Following', 'Valid', 'Invalid', 'Appointed', 'Converted'] as const;
export const LEAD_GRADE = ['A', 'B', 'C'] as const;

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

export interface LeadFollowUpEntry {
  date: string;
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
  /** 线索分级过滤（A/B/C） */
  grade?: string;
  /** 模糊搜索姓名 / 电话 / 需求描述 */
  keyword?: string;
  /** 返回条数上限（缺省不限制） */
  limit?: number;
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
 * 线索身份键：全部为标准化值（lead/lead-normalize.ts 产出），仅作匹配索引。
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
