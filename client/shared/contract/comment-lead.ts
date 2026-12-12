/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 评论线索域（comment_leads 表）。
 */
import type { FollowUpStrategy, LeadInsertInput } from './lead';

/* ------------------------------ 评论线索（获客专题 v0.4） ------------------------------ */

/** 评论线索阶段状态机（唯一来源，推进守卫在主进程 commentLead:advance） */
export type CommentLeadStage =
  | 'New'        // 待处理
  | 'Replied'    // 已公屏回复
  | 'Messaged'   // 已私信
  | 'Contacted'  // 已建联（拿到联系方式/加微）
  | 'Imported'   // 已转线索（进入 leads 表）
  | 'Discarded'; // 弃用

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const COMMENT_LEAD_STAGE = [
  'New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded',
] as const;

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

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const COMMENT_LEAD_QUALITY = ['pending_review', 'verified', 'invalid', 'duplicate'] as const;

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
