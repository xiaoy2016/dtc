/**
 * MCP 输出行映射（形状兼容层）—— tools.ts 拆分产物
 *
 * 服务层 camelCase 行 → MCP 历史输出形状；字段集与历史版本一致，
 * Agent 侧 skill（zhike-leads）依赖这些字段名，改动需同步 skill references。
 */
import type { LeadRow } from '../../../services/sqlite/leads';
import type { CommentLeadRecord } from '../../../shared/contract/comment-lead';

/** 服务层 LeadRow（camelCase）→ MCP 工具输出形状（字段集与历史版本一致，不含 identity/fromCaptureId） */
export function mapLeadRow(r: LeadRow) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    source: r.source,
    grade: r.grade,
    demand: r.demand,
    budget: r.budget,
    status: r.status,
    nextFollowUp: r.nextFollowUp,
    followUpCount: r.followUpCount,
    followUpHistory: r.followUpHistory,
    quality: r.quality,
    mergedInto: r.mergedInto,
    isCustomerCreated: r.isCustomerCreated,
    initialScore: r.initialScore,
    suggestedReply: r.suggestedReply,
    followUpStrategy: r.followUpStrategy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** 服务层 CommentLeadRecord（camelCase）→ MCP 历史输出形状（snake_case 行） */
export function mapCommentLeadRow(r: CommentLeadRecord) {
  return {
    id: r.id,
    platform: r.platform,
    source_type: r.sourceType,
    author_name: r.authorName,
    author_user_id: r.authorUserId ?? null,
    comment_text: r.commentText,
    comment_count: r.commentCount,
    intent_score: r.intentScore,
    intent_signals: r.intentSignals,
    summary: r.summary,
    suggested_reply: r.suggestedReply,
    suggested_dm: r.suggestedDm,
    hook: r.hook,
    follow_up_strategy: r.followUpStrategy,
    stage: r.stage,
    quality: r.quality,
    imported_lead_id: r.importedLeadId || null,
    first_seen_at: r.firstSeenAt,
    last_seen_at: r.lastSeenAt,
  };
}
