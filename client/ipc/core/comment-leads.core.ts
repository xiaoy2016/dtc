/**
 * IPC core · 评论线索域 —— 唯一实现入口（校验 → services/sqlite → 结果）。
 * coreCommentLead* 为 IPC 通道（包装形状）；coreCommentLeadWrite/Patch/ImportAuto
 * 为 MCP-only 平铺形状操作，未来开 IPC 通道直接复用。
 */
import {
  commentLeadList, commentLeadGet, commentLeadUpsertBatch, commentLeadAdvance,
  commentLeadSetQuality, commentLeadLinkLead, commentLeadImportAtomic, commentLeadRemove,
  commentLeadStats, commentLeadPatch, commentLeadImportAuto,
} from '../../services/sqlite';
import { rpaAudit } from '../../services/collect/audit-db';
import type { CommentLeadUpsertInput, CommentLeadStage } from '../../shared/contract/comment-lead';
import { COMMENT_LEAD_STAGE } from '../../shared/contract/comment-lead';
import {
  validateCommentLeadList, validateCommentLeadGet, validateCommentLeadUpsert,
  validateCommentLeadAdvance, validateCommentLeadSetQuality, validateCommentLeadLinkLead,
  validateCommentLeadImportAsLead, validateCommentLeadRemove,
} from '../validator/comment-leads.validator';
import { assertEnum, requireStr } from './args';

/* ------------------------------ IPC 通道（包装形状） ------------------------------ */

export function coreCommentLeadList(args: unknown) {
  return commentLeadList(validateCommentLeadList(args));
}

export function coreCommentLeadGet(args: unknown) {
  return commentLeadGet(validateCommentLeadGet(args).id);
}

export function coreCommentLeadUpsert(args: unknown) {
  return commentLeadUpsertBatch(validateCommentLeadUpsert(args).items as CommentLeadUpsertInput[]);
}

export function coreCommentLeadAdvance(args: unknown) {
  const { id, toStage, logEntry } = validateCommentLeadAdvance(args);
  return commentLeadAdvance(id, toStage, logEntry);
}

export function coreCommentLeadSetQuality(args: unknown) {
  const { id, quality, logEntry } = validateCommentLeadSetQuality(args);
  return commentLeadSetQuality(id, quality, logEntry);
}

export function coreCommentLeadLinkLead(args: unknown) {
  const { id, leadId } = validateCommentLeadLinkLead(args);
  return commentLeadLinkLead(id, leadId);
}

export function coreCommentLeadImportAsLead(args: unknown) {
  const { commentLeadId, lead, logEntry } = validateCommentLeadImportAsLead(args);
  return commentLeadImportAtomic(
    commentLeadId,
    lead as unknown as Parameters<typeof commentLeadImportAtomic>[1],
    logEntry,
  );
}

export function coreCommentLeadRemove(args: unknown) {
  return commentLeadRemove(validateCommentLeadRemove(args).id);
}

export function coreCommentLeadStats() {
  return commentLeadStats();
}

/* ------------------------------ MCP-only（平铺形状） ------------------------------ */

/**
 * WorkBuddy 分析写入（平铺形状唯一入口，MCP zhike_write_comment_leads 与
 * IPC commentLead:write 共用）：校验 + 行级形状映射 → coreCommentLeadWrite。
 * 错误消息为工具面契约原文，改动需同步 test/mcp/mcp-http-tools.test.ts 断言。
 */
export function coreCommentLeadWriteFlat(a: Record<string, unknown>) {
  const rawLeads = a.leads;
  if (!Array.isArray(rawLeads) || rawLeads.length === 0) {
    throw new Error('缺少必填参数 leads（非空数组）');
  }
  if (rawLeads.length > 200) throw new Error('单批最多 200 条（拆批写入）');
  const now = new Date().toISOString();
  const items = rawLeads.map((raw, i) => {
    const it = raw as Record<string, unknown>;
    const platform = typeof it.platform === 'string' && it.platform.trim() ? it.platform.trim() : '';
    const authorName = typeof it.authorName === 'string' && it.authorName.trim() ? it.authorName.trim() : '';
    const commentText = typeof it.commentText === 'string' && it.commentText.trim() ? it.commentText.trim() : '';
    if (!platform || !authorName || !commentText) {
      throw new Error(`leads[${i}] 缺少必填字段 platform / authorName / commentText`);
    }
    const signals = Array.isArray(it.intentSignals) ? (it.intentSignals as unknown[]).map(String) : [];
    const note = typeof it.analysisNote === 'string' && it.analysisNote.trim() ? it.analysisNote.trim() : '';
    const score = Math.max(0, Math.min(100, Math.round(Number(it.intentScore) || 0)));
    const datasetId = typeof it.datasetId === 'string' && it.datasetId.trim() ? it.datasetId.trim() : null;
    return {
      platform,
      sourceType: 'public' as const,
      authorName,
      contentRef: typeof it.contentRef === 'string' ? it.contentRef : '',
      commentText,
      intentScore: score,
      intentSignals: signals,
      summary: typeof it.summary === 'string' ? it.summary : '',
      suggestedReply: typeof it.suggestedReply === 'string' ? it.suggestedReply : '',
      suggestedDm: typeof it.suggestedDm === 'string' ? it.suggestedDm : '',
      hook: typeof it.hook === 'string' ? it.hook : '',
      followUpStrategy: it.followUpStrategy as CommentLeadUpsertInput['followUpStrategy'],
      datasetId,
      logEntry: {
        at: now,
        action: 'analyze' as const,
        detail: `WorkBuddy 分析写入（MCP）｜评分 ${score}｜${signals.join('/') || '无信号'}`,
        ...(note ? { result: note } : {}),
      },
    };
  });
  const src = (a.source ?? {}) as { taskId?: unknown; datasetId?: unknown };
  return coreCommentLeadWrite(items, {
    taskId: typeof src.taskId === 'string' ? src.taskId : undefined,
    datasetId: typeof src.datasetId === 'string' ? src.datasetId : undefined,
  });
}

/** WorkBuddy 批量写入评论线索（items 已由适配层映射为 CommentLeadUpsertInput）+ 溯源审计 */
export function coreCommentLeadWrite(
  items: CommentLeadUpsertInput[],
  source?: { taskId?: string; datasetId?: string },
) {
  const now = new Date().toISOString();
  const srcBits: string[] = [];
  if (typeof source?.taskId === 'string' && source.taskId) srcBits.push(`taskId=${source.taskId}`);
  if (typeof source?.datasetId === 'string' && source.datasetId) srcBits.push(`datasetId=${source.datasetId}`);
  const out = commentLeadUpsertBatch(items);
  // 溯源审计：每条涉及记录写 trace 事件（zhike_trace 按 leadId=评论线索 id 可查）
  for (const r of out.records) {
    rpaAudit.append({
      id: `rpaudit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${r.id.slice(-4)}`,
      runId: r.id,
      at: now,
      event: 'trace',
      platform: r.platform,
      scriptVersion: '-',
      detail: `WorkBuddy 分析写入评论线索（${srcBits.length ? `来源 ${srcBits.join(' ')}；` : ''}created=${out.created} updated=${out.updated}）`,
    });
  }
  return {
    created: out.created,
    updated: out.updated,
    records: out.records.map((r) => ({
      id: r.id, platform: r.platform, authorName: r.authorName,
      stage: r.stage, intentScore: r.intentScore, importedLeadId: r.importedLeadId,
    })),
  };
}

/** 局部更新评论线索（阶段/建议话术/跟进策略；不走状态机守卫） */
export function coreCommentLeadPatch(a: Record<string, unknown>): { updated: boolean; id: string } {
  const id = requireStr(a, 'id');
  const stage = a.stage;
  assertEnum('stage', stage, COMMENT_LEAD_STAGE);
  return commentLeadPatch(id, {
    stage: (stage ?? undefined) as CommentLeadStage | undefined,
    suggestedReply: a.suggestedReply,
    suggestedDm: a.suggestedDm,
    followUpStrategy: a.followUpStrategy,
  });
}

/** 评论线索自动转 CRM 线索（已导入幂等返回；手机号命中挂靠；否则建档） */
export function coreCommentLeadImportAuto(a: Record<string, unknown>) {
  const id = requireStr(a, 'id');
  assertEnum('grade', a.grade, ['A', 'B', 'C']);
  return commentLeadImportAuto(id, {
    grade: a.grade as string | undefined,
    phone: typeof a.phone === 'string' ? a.phone : undefined,
    idPrefix: 'mcp',
  });
}
