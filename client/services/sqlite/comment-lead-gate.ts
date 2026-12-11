/**
 * 线索质检入库闸门（T-AC-006 · 原合并 T-W4-001/T-E9-001~004）
 *
 * 渲染层判定 qualified 的评论证据入库为线索前的唯一闸门（mining:intake 单通道）：
 * ① 标准化：昵称 normalizeNickname（raw 保留 author_name_raw，标准化值进 author_name）
 * ② 去重：键 = platform + 联系人标识（author_user_id 优先，缺则标准化昵称 author_key）
 *    命中既有线索 → 不新建：追加（comment_count+1 / last_seen 更新 / score 取 max / 非空覆盖）
 *    ——平台 userId 相同的证据重复追加属同一线索正常追加，不产生 duplicate 标签
 * ③ 质量标签：新线索默认 pending_review；同标准化昵称但不同 userId 的新行记 duplicate 提示人工合并
 *    （合并/撤销 UI 属后续任务，本层只做标记与查询透出）
 * ④ 幂等：同证据（内容键 normalizeContentKey + 评论键 normalizeCommentKey）重复提交 →
 *    静默跳过并计数 idempotentSkips，不重复追加（判据 comment_evidence(lead_id, dedupe_key)）
 *
 * 本层只做 DB 事务（判定 + 写行）；证据文件落盘由 mining/intake 编排层在事务提交后
 * 对 evidenceTargets 逐条 attach（dedupe_key 随 evidenceInsert 落库）。
 * 标准化纯函数见 shared/lead-normalize.ts；行结构复用 comment-leads.ts 的 SELECT/parse。
 */

import { getDb } from './connection';
import type {
  CommentLeadRecord,
  CommentLeadUpsertInput,
  ExecutionLogEntry,
} from '../../shared/contract';
import { normalizeNickname, normalizeCommentKey } from '../../shared/lead-normalize';
import {
  COMMENT_LEAD_SELECT,
  parseCommentLeadRow,
  normalizeAuthorName,
  commentLeadGet,
  evidenceDedupeHit,
} from './comment-leads';

/** 闸门证据上下文（单次入库调用共享一张截图证据）：内容键 + 评论键（幂等键两半） */
export interface CommentLeadGateEvidence {
  /** 内容键（mining/intake 编排层经 normalizeContentKey 归一化的截图页面 URL） */
  contentKey: string;
  /** 评论键（闸门内经 normalizeCommentKey 归一化的评论文本；空则该条证据不做幂等判定） */
  commentKey?: string;
}

/** 闸门结果：涉及线索（新→旧）+ 统计 + 证据待挂目标（编排层落盘后计 updatedEvidence） */
export interface CommentLeadGateResult {
  records: CommentLeadRecord[];
  /** 新建线索数 */
  created: number;
  /** 命中既有线索未新建条数（含无证据纯聚合） */
  dedupHits: number;
  /** 同证据重复提交静默跳过条数 */
  idempotentSkips: number;
  /** 本次因「同标准化昵称不同 userId」新建并记 duplicate 的条数 */
  duplicateMarked: number;
  /** 证据待挂目标（幂等判定已通过；编排层逐条 attach） */
  evidenceTargets: Array<{ leadId: string; dedupeKey: string }>;
}

/**
 * 质检闸门核心（单事务）：标准化 → 幂等判定 → 去重定位 → 新建/追加 → 质量标签。
 * items 为 analyzeShotComments 产出的入库输入（可带 platformUserId）；
 * evidence 可空（无证据时仅做线索聚合，不入证）。
 */
export function commentLeadGateIntake(
  items: CommentLeadUpsertInput[],
  evidence?: CommentLeadGateEvidence
): CommentLeadGateResult {
  const d = getDb();
  const now = new Date().toISOString();
  let created = 0;
  let dedupHits = 0;
  let idempotentSkips = 0;
  let duplicateMarked = 0;
  /** 本次调用已定向的证据键（同一截图同评论文本重复出现 → 第二条视为幂等跳过） */
  const targetedKeys = new Set<string>();
  const touchedIds = new Set<string>();
  const evidenceTargets: Array<{ leadId: string; dedupeKey: string }> = [];

  const evContent = evidence?.contentKey ?? '';

  const insert = d.prepare(`
    INSERT INTO comment_leads
      (id, platform, channel_account_id, content_ref, source_type,
       author_name, author_name_raw, author_user_id, author_key, dedup_key, quality,
       comment_text, comment_count,
       intent_score, intent_signals, summary, suggested_reply, suggested_dm, hook,
       stage, execution_log, first_seen_at, last_seen_at, created_at, updated_at)
    VALUES
      (@id, @platform, @channelAccountId, @contentRef, @sourceType,
       @authorName, @authorNameRaw, @authorUserId, @authorKey, @dedupKey, @quality,
       @commentText, 1,
       @intentScore, @intentSignals, @summary, @suggestedReply, @suggestedDm, @hook,
       'New', @executionLog, @now, @now, @now, @now)
  `);

  const append = d.prepare(`
    UPDATE comment_leads SET
      comment_count   = comment_count + 1,
      comment_text    = @commentText,
      last_seen_at    = @lastSeenAt,
      intent_score    = MAX(intent_score, @intentScore),
      intent_signals  = @intentSignals,
      summary         = CASE WHEN @summary != '' THEN @summary ELSE summary END,
      suggested_reply = CASE WHEN @suggestedReply != '' THEN @suggestedReply ELSE suggested_reply END,
      suggested_dm    = CASE WHEN @suggestedDm != '' THEN @suggestedDm ELSE suggested_dm END,
      hook            = CASE WHEN @hook != '' THEN @hook ELSE hook END,
      execution_log   = @executionLog,
      updated_at      = @updatedAt
    WHERE id = @id
  `);

  /** 命中行认领回填：author_user_id / dedup_key 补写为 uid 键（OCR 历史行与带 uid 证据同人收敛） */
  const adopt = d.prepare(
    'UPDATE comment_leads SET author_user_id = @userId, dedup_key = @dedupKey, updated_at = @updatedAt WHERE id = @id'
  );

  const run = d.transaction(() => {
    for (const item of items) {
      const rawName = typeof item.authorName === 'string' ? item.authorName : '';
      // ① 标准化（raw 原值保留；标准化为空时回退 raw，最终兜底「未知用户」）
      const displayName = normalizeNickname(rawName) || rawName.trim() || '未知用户';
      const userId = typeof item.platformUserId === 'string' ? item.platformUserId.trim() : '';
      const platform = item.platform;
      const authorKey = `${platform}::${normalizeAuthorName(displayName)}`;
      const dedupKey = userId ? `${platform}::uid:${userId}` : authorKey;

      // 评论键（幂等键后半；评论文本为空则该条证据不做幂等判定）
      const commentKey = normalizeCommentKey(item.commentText ?? '');
      const evKey =
        evContent && commentKey && evidence
          ? `${evContent}::${commentKey}`
          : null;

      // ② 去重定位：userId 优先，缺则标准化昵称
      let target: ReturnType<typeof parseCommentLeadRow> | null = null;
      if (userId) {
        const byUid = d
          .prepare(`${COMMENT_LEAD_SELECT} WHERE platform = ? AND author_user_id = ? LIMIT 1`)
          .get(platform, userId) as Record<string, unknown> | undefined;
        if (byUid) target = parseCommentLeadRow(byUid);
      }
      let differentUserSameName = false;
      if (!target) {
        const byKey = d
          .prepare(
            `${COMMENT_LEAD_SELECT} WHERE author_key = ?
             ORDER BY (author_user_id IS NULL) DESC, created_at ASC LIMIT 1`
          )
          .get(authorKey) as Record<string, unknown> | undefined;
        if (byKey) {
          const row = parseCommentLeadRow(byKey);
          if (row.authorUserId && row.authorUserId !== userId) {
            // 同标准化昵称但不同 userId：不合并，下面走新建并记 duplicate
            differentUserSameName = true;
          } else {
            target = row;
          }
        }
      }

      // ③ 幂等判定（最优先）：命中线索下同内容键+评论键的证据已存在 → 整条静默跳过
      if (target && evKey) {
        if (targetedKeys.has(`${target.id}::${evKey}`) || evidenceDedupeHit(target.id, evKey)) {
          idempotentSkips += 1;
          continue;
        }
      }

      if (differentUserSameName || !target) {
        // ④ 新建：质量标签 pending_review（不同 userId 同昵称 → duplicate 提示人工合并）
        const id = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const logEntry: ExecutionLogEntry | undefined = item.logEntry
          ? { ...item.logEntry, at: item.logEntry.at || now }
          : {
              at: now,
              action: 'analyze',
              detail: `质检闸门入库｜评分 ${item.intentScore ?? 0}`,
              result: differentUserSameName ? '同昵称疑同人，记 duplicate 待人工合并' : '有效线索',
            };
        insert.run({
          id,
          platform,
          channelAccountId: item.channelAccountId ?? null,
          contentRef: item.contentRef ?? '',
          sourceType: item.sourceType,
          authorName: displayName,
          authorNameRaw: rawName,
          authorUserId: userId || null,
          authorKey,
          dedupKey,
          quality: differentUserSameName ? 'duplicate' : 'pending_review',
          commentText: item.commentText,
          intentScore: item.intentScore ?? 0,
          intentSignals: JSON.stringify(item.intentSignals ?? []),
          summary: item.summary ?? '',
          suggestedReply: item.suggestedReply ?? '',
          suggestedDm: item.suggestedDm ?? '',
          hook: item.hook ?? '',
          executionLog: JSON.stringify(logEntry ? [logEntry] : []),
          now,
        });
        created += 1;
        if (differentUserSameName) duplicateMarked += 1;
        touchedIds.add(id);
        if (evKey) {
          targetedKeys.add(`${id}::${evKey}`);
          evidenceTargets.push({ leadId: id, dedupeKey: evKey });
        }
        continue;
      }

      // ⑤ 命中既有线索：追加（不新建）；可认领时回填 author_user_id/dedup_key
      if (evKey) {
        targetedKeys.add(`${target.id}::${evKey}`);
        evidenceTargets.push({ leadId: target.id, dedupeKey: evKey });
      }
      const mergedLog: ExecutionLogEntry[] = [...target.executionLog];
      const logEntry: ExecutionLogEntry | undefined = item.logEntry
        ? { ...item.logEntry, at: item.logEntry.at || now }
        : {
            at: now,
            action: 'dedup',
            detail: '质检闸门去重命中：既有线索追加',
            result: evKey ? '追加证据' : '聚合更新',
          };
      if (logEntry) mergedLog.push(logEntry);
      if (mergedLog.length > 50) mergedLog.splice(0, mergedLog.length - 50);

      append.run({
        commentText: item.commentText,
        lastSeenAt: now,
        intentScore: item.intentScore ?? 0,
        intentSignals: JSON.stringify(
          (item.intentSignals ?? []).length ? item.intentSignals ?? [] : target.intentSignals
        ),
        summary: item.summary ?? '',
        suggestedReply: item.suggestedReply ?? '',
        suggestedDm: item.suggestedDm ?? '',
        hook: item.hook ?? '',
        executionLog: JSON.stringify(mergedLog),
        updatedAt: now,
        id: target.id,
      });
      if (userId && !target.authorUserId) {
        // 认领回填：dedup_key 换为 uid 键（author_key 保留供无 uid 证据聚合命中）
        adopt.run({ userId, dedupKey, updatedAt: now, id: target.id });
      }
      dedupHits += 1;
      touchedIds.add(target.id);
    }
  });

  run();
  const records = [...touchedIds]
    .map((id) => commentLeadGet(id))
    .filter((r): r is CommentLeadRecord => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { records, created, dedupHits, idempotentSkips, duplicateMarked, evidenceTargets };
}

/** 评论幂等键（供编排层/测试复用）：内容键 + 评论键拼接 */
export function commentEvidenceDedupeKey(contentKey: string, commentText: string): string {
  return `${contentKey}::${normalizeCommentKey(commentText)}`;
}
