/**
 * IPC 接口定义 · 评论线索域（获客专题 v0.4）：commentLead:*（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { CommentLeadQuery, CommentLeadUpsertInput, CommentLeadRecord, CommentLeadStats, CommentLeadStage, CommentLeadQuality, ExecutionLogEntry } from '../../shared/contract/comment-lead';

export type {
  CommentLeadQuery,
  CommentLeadUpsertInput,
  CommentLeadRecord,
  CommentLeadStats,
};

/* ---------- 查询/单条 ---------- */
export type CommentLeadListArgs = Partial<CommentLeadQuery>;
export type CommentLeadListResult = CommentLeadRecord[];
export interface CommentLeadGetArgs { id: string }
export type CommentLeadGetResult = CommentLeadRecord | null;

/* ---------- 批量写入（采集落库入口，upsert 语义） ---------- */
export interface CommentLeadUpsertArgs { items: CommentLeadUpsertInput[] }
export interface CommentLeadUpsertResult {
  created: number;
  updated: number;
  records: Array<{ id: string; platform: string; authorName: string; stage: string; intentScore: number; importedLeadId: string }>;
}

/* ---------- 推进/质检/关联/导入 ---------- */
export interface CommentLeadAdvanceArgs {
  id: string;
  toStage: CommentLeadStage;
  logEntry?: ExecutionLogEntry;
}
export type CommentLeadAdvanceResult = CommentLeadRecord;
export interface CommentLeadSetQualityArgs {
  id: string;
  /** T-AC-007：duplicate 是闸门系统标签，人工通道拒绝 */
  quality: Exclude<CommentLeadQuality, 'duplicate'>;
  logEntry?: ExecutionLogEntry;
}
export type CommentLeadSetQualityResult = CommentLeadRecord;
export interface CommentLeadLinkLeadArgs { id: string; leadId: string }
export type CommentLeadLinkLeadResult = CommentLeadRecord;
export interface CommentLeadImportAsLeadArgs {
  commentLeadId: string;
  lead: Record<string, unknown>;
  logEntry: ExecutionLogEntry;
}
export interface CommentLeadImportAsLeadResult { commentLead: CommentLeadRecord; leadId: string }
export interface CommentLeadRemoveArgs { id: string }
