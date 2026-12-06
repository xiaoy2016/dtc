/**
 * 评论采集 RPA —— 共享数据契约（本包唯一类型所有方）
 *
 * 设计纪律：
 *   1. 本文件只放"数据形状"，不含行为、不含 IO、不引用任何运行环境（node/electron）。
 *   2. 前后端与主进程均从此处 import type，IPC 契约经 client/shared/contract.ts re-export 保持路径稳定。
 *   3. 意图信号枚举 MINING_COMMENT_TYPES 与 mining-engine 保持一致（复用既有七类语义，ADR-0029）。
 */

/** 意向分级（四档，本地规则引擎产出，仅作初筛排序，不直接产生线索） */
export type IntentGrade = 'high' | 'medium' | 'low' | 'irrelevant';

/** 人工复核状态：待复核 / 通过 / 忽略（转线索由既有 commentLead 闸门承担，不在本模块内） */
export type ReviewStatus = 'pending' | 'approved' | 'ignored';

/** 审计事件类型（全链路留痕；只保留采集/清理真实发出的事件） */
export type RpaAuditEvent =
  | 'job-start'
  | 'job-end'
  | 'selector-stale'
  | 'login-wall'
  | 'data-purged'
  /** B2 通用采集引擎（本地 Chrome 扩展通道）任务事件 */
  | 'collect-task';

/** 单条采集目标（关键词 + 平台，账号可选） */
export interface RpaJobTarget {
  /** 平台键（对应 RpaPlatformScript.platform / collector_accounts.platform） */
  platform: string;
  /** 搜索关键词（1~5 个由上层约束） */
  keywords: string[];
  /** 采集账号 id；缺省时由主进程按平台自动挑选 connected 账号 */
  accountId?: string;
}

/** 一次采集作业的输入（采集上限由脚本 limits 决定，不在输入面暴露） */
export interface RpaJobInput {
  targets: RpaJobTarget[];
}

/**
 * 一条结构化评论（抓取产物，主表 comment_capture 的行）
 *
 * 合规：只含公开可见字段（作者昵称/文本/时间/点赞/来源 URL），不含任何隐私字段。
 */
export interface CapturedComment {
  /** 去重主键 = platform|normalize(作者)|normalize(文本) */
  id: string;
  runId: string;
  platform: string;
  accountId?: string;
  /** 内容标识（视频/笔记 id 或归一化 URL；源数据缺失时可空） */
  contentRef?: string;
  /** 评论所在页面 URL（溯源） */
  sourceUrl: string;
  authorName: string;
  commentText: string;
  /** 发布时间（平台展示文案，能解析则 ISO） */
  postedAt?: string;
  likes?: number;
  capturedAt: string;
  /** 采集时使用的平台脚本版本（溯源 + 改版影响面定位） */
  scriptVersion: string;
}

/**
 * 一条采集到的内容（视频/笔记）——「采集了哪个视频」的实体记录（主表 capture_content）
 *
 * 评论按 contentRef 挂在内容之下：复核工作台先看内容、再看该内容下的评论。
 * 跨批次同内容幂等（主键 content_ref + platform，重复采集只更新 last_seen_at / title）。
 */
export interface CapturedContent {
  /** 内容标识（与 CapturedComment.contentRef 同口径：归一化 URL / 视频 id） */
  contentRef: string;
  platform: string;
  /** 首次采集到该内容的批次 */
  runId: string;
  /** 内容页 URL（溯源） */
  sourceUrl: string;
  /** 内容标题（下钻时读页面标题；读不到则空串，UI 回退显示 URL） */
  title: string;
  /** 首次采集时间 */
  capturedAt: string;
  /** 最近一次采集时间（留存清理的依据） */
  lastSeenAt: string;
}

/** 规则命中原因（可解释：命中了哪个信号、哪个词、权重多少） */
export interface RuleHit {
  /** 意向信号类型（DirectPurchase / PriceAsk / ...；噪声为 Noise） */
  signal: string;
  /** 命中的关键词或正则描述 */
  keyword: string;
  /** 该命中贡献的权重（正=意向，负=噪声惩罚） */
  weight: number;
}

/** 本地规则引擎的打分结果 */
export interface GradeResult {
  /** 0~100 的意向分（clamp 后） */
  score: number;
  grade: IntentGrade;
  hits: RuleHit[];
}

/** 带分级 + 复核状态的评论（复核工作台展示行） */
export interface GradedComment extends CapturedComment {
  score: number;
  grade: IntentGrade;
  /** 命中原因的可读摘要（"询价:多少钱(+25)；本地:同城(+10)"） */
  hitReasons: string[];
  reviewStatus: ReviewStatus;
  /** 所属内容标题（查询时从 capture_content JOIN 带出；缺失为 undefined，UI 回退显示 URL） */
  contentTitle?: string;
}

/** 批次汇总（capture_run 表行；采集批次/审计数据链保留） */
export interface RpaRunSummary {
  runId: string;
  status: 'Done' | 'Aborted' | 'Failed';
  platform: string;
  /** 采集账号（v14.2.3 加维度：并行多账号后 runs 需按账号观测；历史行为空） */
  accountId?: string;
  /** 关键词摘要（capture_run.keyword_summary，形如 "platform:kw1/kw2 | …"） */
  keywordSummary?: string;
  collected: number;
  graded: Record<IntentGrade, number>;
  errors: string[];
  startedAt: string;
  finishedAt: string;
}

/** 审计条目（append-only，落 rpa_audit_log） */
export interface RpaAuditEntry {
  id: string;
  runId: string;
  at: string;
  event: RpaAuditEvent;
  platform: string;
  scriptVersion: string;
  detail: string;
}

/** 评论列表查询条件 */
export interface CommentQuery {
  runId?: string;
  platform?: string;
  grade?: IntentGrade;
  reviewStatus?: ReviewStatus;
  keyword?: string;
  limit?: number;
}

/** 复核操作结果（部分成功语义，与既有闸门风格一致） */
export interface ReviewOutcome {
  ok: boolean;
  /** 实际更新条数（pending → 目标状态） */
  updated: number;
  /** 跳过数（已处理/不存在） */
  skipped: number;
}
