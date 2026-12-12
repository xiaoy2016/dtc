/**
 * IPC 参数校验 · 评论线索域（获客专题 v0.4）：commentLead:*。
 * 边界纪律：id 必填非空；toStage/quality 为枚举；upsert 批量非空数组
 * （单条线索必填字段由 comment-lead-gate 门控校验，此处只守边界）。
 */
import { reqStr, reqObj, optObj, reqArr, reqEnum, optStr, optEnum } from './kit';
import type {
  CommentLeadListArgs,
  CommentLeadGetArgs,
  CommentLeadUpsertArgs,
  CommentLeadAdvanceArgs,
  CommentLeadSetQualityArgs,
  CommentLeadLinkLeadArgs,
  CommentLeadImportAsLeadArgs,
  CommentLeadRemoveArgs,
} from '../interface/comment-leads.interface';
import type { CommentLeadStage, CommentLeadQuality, ExecutionLogEntry } from '../../shared/contract/comment-lead';
import { COMMENT_LEAD_STAGE, COMMENT_LEAD_QUALITY } from '../../shared/contract/comment-lead';

export const validateCommentLeadList = (args: unknown): CommentLeadListArgs => {
  const q = optObj(args, 'query') ?? {};
  return {
    stage: optEnum(q, 'stage', COMMENT_LEAD_STAGE) as CommentLeadStage | undefined,
    platform: optStr(q, 'platform'),
    sourceType: optEnum(q, 'sourceType', ['owned', 'public']) as 'owned' | 'public' | undefined,
    quality: optEnum(q, 'quality', COMMENT_LEAD_QUALITY) as CommentLeadQuality | undefined,
    keyword: optStr(q, 'keyword'),
  };
};
export const validateCommentLeadGet = (args: unknown): CommentLeadGetArgs => ({
  id: reqStr(args, 'id'),
});
export const validateCommentLeadUpsert = (args: unknown): CommentLeadUpsertArgs => ({
  items: reqArr(args, 'items') as CommentLeadUpsertArgs['items'],
});
export const validateCommentLeadAdvance = (args: unknown): CommentLeadAdvanceArgs => ({
  id: reqStr(args, 'id'),
  toStage: reqEnum(args, 'toStage', COMMENT_LEAD_STAGE) as CommentLeadStage,
  logEntry: optObj(args, 'logEntry') as ExecutionLogEntry | undefined,
});
export const validateCommentLeadSetQuality = (args: unknown): CommentLeadSetQualityArgs => ({
  id: reqStr(args, 'id'),
  // T-AC-007 纪律：duplicate 是闸门系统标签，人工通道拒绝（db 层同样兜底校验）
  quality: reqEnum(args, 'quality', ['pending_review', 'verified', 'invalid']) as Exclude<CommentLeadQuality, 'duplicate'>,
  logEntry: optObj(args, 'logEntry') as ExecutionLogEntry | undefined,
});
export const validateCommentLeadLinkLead = (args: unknown): CommentLeadLinkLeadArgs => ({
  id: reqStr(args, 'id'),
  leadId: reqStr(args, 'leadId'),
});
export const validateCommentLeadImportAsLead = (args: unknown): CommentLeadImportAsLeadArgs => ({
  commentLeadId: reqStr(args, 'commentLeadId'),
  lead: reqObj(args, 'lead'),
  logEntry: reqObj(args, 'logEntry') as ExecutionLogEntry,
});
export const validateCommentLeadRemove = (args: unknown): CommentLeadRemoveArgs => ({
  id: reqStr(args, 'id'),
});
