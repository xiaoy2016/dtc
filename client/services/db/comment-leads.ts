/**
 * SQLite 数据层 —— 评论线索域（获客专题 v0.4 / 获客执行台 v1.0 · doc5）：
 * 评论线索（comment_leads）+ 截图证据（comment_evidence）+ 跟进记录（lead_followups）
 */

import { getDb, safeParse } from './connection';
import type {
  CommentLeadStage,
  CommentLeadQuality,
  CommentLeadRecord,
  CommentLeadUpsertInput,
  CommentEvidence,
  EvidenceSource,
  FollowUpRecord,
  ExecutionLogEntry,
} from '../../shared/contract';
import { type LeadInsert } from './leads';
import { leadDedupGate, candidateFromLeadInsert } from './lead-gate';

/* ------------------------------ 评论线索（获客专题 v0.4） ------------------------------ */

/** 阶段状态机合法迁移表（唯一来源，commentLeadAdvance 守卫）
 *  注：建联（Contacted）可自 New/Replied 直接发生——拿到联系方式不必然经过私信 */
const COMMENT_STAGE_TRANSITIONS: Record<CommentLeadStage, CommentLeadStage[]> = {
  New: ['Replied', 'Messaged', 'Contacted', 'Discarded'],
  Replied: ['Messaged', 'Contacted', 'Discarded'],
  Messaged: ['Contacted', 'Discarded'],
  Contacted: ['Imported', 'Discarded'],
  Imported: [],
  Discarded: [],
};

/** 作者名归一化：trim + 全角转半角 + 小写（聚合键生成用；闸门复用，键基于标准化昵称再归一） */
export function normalizeAuthorName(name: string): string {
  return name
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .toLowerCase();
}

/** 评论线索行 SELECT（闸门等兄弟模块复用；列名映射与 parseCommentLeadRow 对齐） */
export const COMMENT_LEAD_SELECT = `  SELECT id, platform, channel_account_id AS channelAccountId, content_ref AS contentRef,
         source_type AS sourceType, author_name AS authorName, author_key AS authorKey,
         author_name_raw AS authorNameRaw, author_user_id AS authorUserId,
         quality, dedup_key AS dedupKey,
         comment_text AS commentText, comment_count AS commentCount,
         intent_score AS intentScore, intent_signals AS intentSignals,
         summary, suggested_reply AS suggestedReply, suggested_dm AS suggestedDm,
         hook, stage, imported_lead_id AS importedLeadId, execution_log AS executionLog,
         first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt,
         created_at AS createdAt, updated_at AS updatedAt
  FROM comment_leads
`;

const COMMENT_QUALITY_VALUES: readonly string[] = ['pending_review', 'verified', 'invalid', 'duplicate'];

function parseQuality(raw: unknown): CommentLeadQuality {
  return COMMENT_QUALITY_VALUES.includes(String(raw)) ? (raw as CommentLeadQuality) : 'pending_review';
}

/** 行 → 记录（闸门/列表/单查共用；导出供 comment-lead-gate 复用） */
export function parseCommentLeadRow(raw: Record<string, unknown>): CommentLeadRecord {
  return {
    id: raw.id as string,
    platform: raw.platform as string,
    channelAccountId: (raw.channelAccountId ?? null) as string | null,
    contentRef: (raw.contentRef as string) ?? '',
    sourceType: raw.sourceType as 'owned' | 'public',
    authorName: raw.authorName as string,
    authorKey: raw.authorKey as string,
    commentText: raw.commentText as string,
    commentCount: Number(raw.commentCount ?? 1),
    intentScore: Number(raw.intentScore ?? 0),
    intentSignals: safeParse((raw.intentSignals as string) ?? '[]', []),
    summary: (raw.summary as string) ?? '',
    suggestedReply: (raw.suggestedReply as string) ?? '',
    suggestedDm: (raw.suggestedDm as string) ?? '',
    hook: (raw.hook as string) ?? '',
    stage: raw.stage as CommentLeadStage,
    importedLeadId: (raw.importedLeadId ?? null) as string | null,
    executionLog: safeParse((raw.executionLog as string) ?? '[]', []),
    firstSeenAt: raw.firstSeenAt as string,
    lastSeenAt: raw.lastSeenAt as string,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
    // T-AC-006 质检闸门列：raw 昵称 / 平台 userId / 质量标签（存量行迁移回填后语义一致）
    authorNameRaw: (raw.authorNameRaw as string) || (raw.authorName as string),
    authorUserId: (raw.authorUserId ?? null) as string | null,
    quality: parseQuality(raw.quality),
  };
}

export function commentLeadGet(id: string): CommentLeadRecord | null {
  const d = getDb();
  const row = d.prepare(`${COMMENT_LEAD_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? parseCommentLeadRow(row) : null;
}

export function commentLeadList(
  query: {
    stage?: CommentLeadStage;
    platform?: string;
    sourceType?: 'owned' | 'public';
    quality?: CommentLeadQuality;
    keyword?: string;
  } = {}
): CommentLeadRecord[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.stage) {
    clauses.push('stage = @stage');
    params.stage = query.stage;
  }
  if (query.platform) {
    clauses.push('platform = @platform');
    params.platform = query.platform;
  }
  if (query.sourceType) {
    clauses.push('source_type = @sourceType');
    params.sourceType = query.sourceType;
  }
  if (query.quality) {
    clauses.push('quality = @quality');
    params.quality = query.quality;
  }
  if (query.keyword) {
    clauses.push('(author_name LIKE @kw OR comment_text LIKE @kw OR summary LIKE @kw)');
    params.kw = `%${query.keyword}%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d
    .prepare(`${COMMENT_LEAD_SELECT} ${where} ORDER BY intent_score DESC, last_seen_at DESC`)
    .all(params) as Record<string, unknown>[];
  return rows.map(parseCommentLeadRow);
}

/**
 * 批量聚合入库：同一 authorKey 仅一行。
 * 新建 → 直接插入；已存在 → comment_count+1、last_seen 更新、score 取最高、
 * 话术/摘要非空则覆盖、first_seen/created 不变。
 * 返回 { created, updated }。
 */
export function commentLeadUpsertBatch(items: CommentLeadUpsertInput[]): {
  created: number;
  updated: number;
  records: CommentLeadRecord[];
} {
  const d = getDb();
  const now = new Date().toISOString();
  let created = 0;
  let updated = 0;
  /** 本次批次涉及的全部记录 id（含更新项），事务提交后统一读取返回 */
  const touchedIds = new Set<string>();

  const insert = d.prepare(`
    INSERT INTO comment_leads
      (id, platform, channel_account_id, content_ref, source_type,
       author_name, author_key, dedup_key, comment_text, comment_count,
       intent_score, intent_signals, summary, suggested_reply, suggested_dm, hook,
       stage, execution_log, first_seen_at, last_seen_at, created_at, updated_at)
    VALUES
      (@id, @platform, @channelAccountId, @contentRef, @sourceType,
       @authorName, @authorKey, @authorKey, @commentText, 1,
       @intentScore, @intentSignals, @summary, @suggestedReply, @suggestedDm, @hook,
       'New', @executionLog, @now, @now, @now, @now)
  `);

  const tx = d.transaction((rows: CommentLeadUpsertInput[]) => {
    for (const item of rows) {
      const authorKey = `${item.platform}::${normalizeAuthorName(item.authorName)}`;
      const existing = d
        .prepare(`${COMMENT_LEAD_SELECT} WHERE author_key = ?`)
        .get(authorKey) as Record<string, unknown> | undefined;

      const logEntry: ExecutionLogEntry | undefined = item.logEntry
        ? { ...item.logEntry, at: item.logEntry.at || now }
        : {
            at: now,
            action: 'analyze',
            detail: `评分 ${item.intentScore ?? 0}｜${(item.intentSignals ?? []).join('/') || '无信号'}`,
            result: (item.intentScore ?? 0) >= 40 ? '有效线索' : '低分保留',
          };

      if (!existing) {
        const id = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        insert.run({
          id,
          platform: item.platform,
          channelAccountId: item.channelAccountId ?? null,
          contentRef: item.contentRef ?? '',
          sourceType: item.sourceType,
          authorName: item.authorName,
          authorKey,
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
        touchedIds.add(id);
        continue;
      }

      // 聚合更新：count+1 / last_seen / score 取最高 / 非空覆盖 / log 追加
      const row = parseCommentLeadRow(existing);
      const mergedLog: ExecutionLogEntry[] = [...row.executionLog];
      if (logEntry) mergedLog.push(logEntry);
      // 轨迹只保留最近 50 条，避免无限膨胀
      if (mergedLog.length > 50) mergedLog.splice(0, mergedLog.length - 50);

      d.prepare(`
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
      `).run({
        commentText: item.commentText,
        lastSeenAt: now,
        intentScore: item.intentScore ?? 0,
        intentSignals: JSON.stringify(
          (item.intentSignals ?? []).length ? item.intentSignals ?? [] : row.intentSignals
        ),
        summary: item.summary ?? '',
        suggestedReply: item.suggestedReply ?? '',
        suggestedDm: item.suggestedDm ?? '',
        hook: item.hook ?? '',
        executionLog: JSON.stringify(mergedLog),
        updatedAt: now,
        id: row.id,
      });
      updated += 1;
      touchedIds.add(row.id);
    }
  });

  tx(items);
  // 事务提交后统一读取涉及的记录（新→旧按 updated_at 倒序），供证据关联 lead id
  const records = [...touchedIds]
    .map((id) => commentLeadGet(id))
    .filter((r): r is CommentLeadRecord => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { created, updated, records };
}

/** 向指定评论线索追加执行轨迹（挖掘引擎 / 建联执行器回调使用） */
export function commentLeadAppendLog(id: string, entry: ExecutionLogEntry): void {
  const d = getDb();
  const row = d
    .prepare('SELECT execution_log FROM comment_leads WHERE id = ?')
    .get(id) as { execution_log: string } | undefined;
  if (!row) throw new Error(`commentLead ${id} not found`);
  const logs = safeParse<ExecutionLogEntry[]>(row.execution_log ?? '[]', []);
  logs.push({ ...entry, at: entry.at || new Date().toISOString() });
  if (logs.length > 50) logs.splice(0, logs.length - 50);
  d.prepare(
    'UPDATE comment_leads SET execution_log = @log, updated_at = @updatedAt WHERE id = @id'
  ).run({ log: JSON.stringify(logs), updatedAt: new Date().toISOString(), id });
}

/**
 * 阶段推进（唯一合法通道）：状态机守卫 + advance 轨迹追加。
 * 非法迁移 / 实体缺失直接抛错（渲染层 Toast）。
 */
export function commentLeadAdvance(
  id: string,
  toStage: CommentLeadStage,
  logEntry?: ExecutionLogEntry
): CommentLeadRecord {
  const d = getDb();
  const current = commentLeadGet(id);
  if (!current) throw new Error(`评论线索 ${id} 不存在`);
  const allowed = COMMENT_STAGE_TRANSITIONS[current.stage] ?? [];
  if (!allowed.includes(toStage)) {
    throw new Error(`非法阶段推进：${current.stage} 不能推进到 ${toStage}`);
  }
  const now = new Date().toISOString();
  const logs: ExecutionLogEntry[] = [
    ...current.executionLog,
    {
      at: now,
      action: 'advance',
      detail: `stage:${current.stage}->${toStage}`,
      ...(logEntry?.detail ? { result: logEntry.detail } : {}),
    },
  ];
  d.prepare(
    'UPDATE comment_leads SET stage = @stage, execution_log = @log, updated_at = @updatedAt WHERE id = @id'
  ).run({
    stage: toStage,
    log: JSON.stringify(logs.length > 50 ? logs.slice(logs.length - 50) : logs),
    updatedAt: now,
    id,
  });
  const updated = commentLeadGet(id);
  if (!updated) throw new Error(`评论线索 ${id} 推进后读取失败`);
  return updated;
}

export function commentLeadRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM comment_leads WHERE id = ?').run(id);
}

/**
 * 人工质检标记（T-AC-007 mark_lead 唯一落库通道）：更新 quality + mark 轨迹留痕。
 * duplicate 为闸门系统标签不可人工设置（契约层类型约束 + 此处 parseQuality 守卫兜底）；
 * 实体缺失抛错（渲染层 Toast / Agent 工具层转失败明细）。
 */
export function commentLeadSetQuality(
  id: string,
  quality: Exclude<CommentLeadQuality, 'duplicate'>,
  logEntry?: ExecutionLogEntry
): CommentLeadRecord {
  // IPC 边界为弱类型：运行时守卫兜底（duplicate 为闸门系统标签，人工通道拒绝）
  const q = String(quality) as CommentLeadQuality;
  if (!COMMENT_QUALITY_VALUES.includes(q) || q === 'duplicate') {
    throw new Error(`非法质量标签：${String(quality)}`);
  }
  const d = getDb();
  const current = commentLeadGet(id);
  if (!current) throw new Error(`评论线索 ${id} 不存在`);
  const now = new Date().toISOString();
  const logs: ExecutionLogEntry[] = [
    ...current.executionLog,
    {
      at: now,
      action: 'mark',
      detail: `人工标记质量:${q}`,
      ...(logEntry?.detail ? { result: logEntry.detail } : {}),
    },
  ];
  d.prepare(
    'UPDATE comment_leads SET quality = @quality, execution_log = @log, updated_at = @updatedAt WHERE id = @id'
  ).run({
    quality: q,
    log: JSON.stringify(logs.length > 50 ? logs.slice(logs.length - 50) : logs),
    updatedAt: now,
    id,
  });
  const updated = commentLeadGet(id);
  if (!updated) throw new Error(`评论线索 ${id} 标记后读取失败`);
  return updated;
}

/** 转线索后回写 leads.id 关联（真值在 comment_leads 侧，A00 ADR） */
export function commentLeadLinkLead(id: string, leadId: string): CommentLeadRecord {
  const d = getDb();
  const current = commentLeadGet(id);
  if (!current) throw new Error(`评论线索 ${id} 不存在`);
  d.prepare(
    'UPDATE comment_leads SET imported_lead_id = @leadId, updated_at = @updatedAt WHERE id = @id'
  ).run({ leadId, updatedAt: new Date().toISOString(), id });
  const updated = commentLeadGet(id);
  if (!updated) throw new Error(`评论线索 ${id} 回写后读取失败`);
  return updated;
}

/**
 * 转线索原子链路（同一事务）：FR-E9 去重网关 → 新建 leads（或自动合并）→ 阶段推进
 * Imported → 回写 imported_lead_id。
 * - 未命中：照旧建档推进
 * - 命中复核队列：不建档、阶段不推进（导入指针暂挂），执行轨迹留档 dedup:queued
 * - 自动合并（精确键）：推进 Imported 并挂到主记录 lead_id
 */
export function commentLeadImportAtomic(
  commentLeadId: string,
  lead: LeadInsert,
  logEntry: ExecutionLogEntry
): CommentLeadRecord {
  const d = getDb();
  const run = d.transaction(() => {
    const gate = leadDedupGate({ row: lead, candidate: candidateFromLeadInsert(lead) });
    if (gate.action === 'queued') {
      const current = commentLeadGet(commentLeadId);
      if (!current) throw new Error(`评论线索 ${commentLeadId} 不存在`);
      const logs: ExecutionLogEntry[] = [
        ...current.executionLog,
        {
          at: new Date().toISOString(),
          action: 'dedup' as const,
          detail: 'dedup:queued',
          result: `命中 ${gate.match?.ruleLevel ?? '?'} → lead ${gate.masterId ?? '?'}（dupe ${gate.dupeId ?? '?'}）`,
        },
      ];
      d.prepare(
        'UPDATE comment_leads SET execution_log = @log, updated_at = @updatedAt WHERE id = @id'
      ).run({ log: JSON.stringify(logs), updatedAt: new Date().toISOString(), id: commentLeadId });
      const updated = commentLeadGet(commentLeadId);
      if (!updated) throw new Error(`评论线索 ${commentLeadId} 读取失败`);
      return updated;
    }
    const targetLeadId = gate.action === 'auto-merged' ? gate.masterId! : gate.leadId!;
    commentLeadAdvance(commentLeadId, 'Imported', logEntry);
    return commentLeadLinkLead(commentLeadId, targetLeadId);
  });
  return run();
}

/** 漏斗统计：阶段计数 / 平台分布 / 质量标签分布（T-AC-006）/ 近 7 日建联（按 advance->Contacted 轨迹）/ 近 7 日新增 */
export function commentLeadStats(): {
  stageCounts: Record<CommentLeadStage, number>;
  platformCounts: Record<string, number>;
  byQuality: Record<CommentLeadQuality, number>;
  weeklyContacted: number;
  last7DaysNew: number[];
} {
  const d = getDb();
  const stageCounts: Record<CommentLeadStage, number> = {
    New: 0, Replied: 0, Messaged: 0, Contacted: 0, Imported: 0, Discarded: 0,
  };
  const platformCounts: Record<string, number> = {};
  const byQuality: Record<CommentLeadQuality, number> = {
    pending_review: 0, verified: 0, invalid: 0, duplicate: 0,
  };

  const rows = d
    .prepare('SELECT platform, stage, quality, execution_log, first_seen_at FROM comment_leads')
    .all() as Array<{ platform: string; stage: string; quality: string; execution_log: string; first_seen_at: string }>;

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const last7DaysNew = [0, 0, 0, 0, 0, 0, 0];
  let weeklyContacted = 0;

  for (const r of rows) {
    const stage = r.stage as CommentLeadStage;
    if (stage in stageCounts) stageCounts[stage] += 1;
    platformCounts[r.platform] = (platformCounts[r.platform] ?? 0) + 1;
    byQuality[parseQuality(r.quality)] += 1;

    const firstSeen = new Date(r.first_seen_at).getTime();
    if (!Number.isNaN(firstSeen)) {
      const dayIndex = Math.floor((now - firstSeen) / dayMs);
      if (dayIndex >= 0 && dayIndex < 7) last7DaysNew[6 - dayIndex] += 1;
    }

    // 近 7 日建联：从执行轨迹中找 advance -> Contacted 的时间
    const logs = safeParse<ExecutionLogEntry[]>(r.execution_log ?? '[]', []);
    if (logs.some((l) => l.action === 'advance' && l.detail.endsWith('->Contacted'))) {
      const contactedAt = [...logs]
        .reverse()
        .find((l) => l.action === 'advance' && l.detail.endsWith('->Contacted'))?.at;
      const t = contactedAt ? new Date(contactedAt).getTime() : NaN;
      if (!Number.isNaN(t) && now - t <= 7 * dayMs) weeklyContacted += 1;
    }
  }

  return { stageCounts, platformCounts, byQuality, weeklyContacted, last7DaysNew };
}

/* ------------------------------ 截图证据 / 跟进（获客执行台 v1.0 · doc5） ------------------------------ */

const EVIDENCE_SELECT = `
  SELECT id, lead_id AS leadId, image_path AS imagePath, ocr_text AS ocrText,
         source, platform, created_at AS createdAt
  FROM comment_evidence
`;

function parseEvidenceRow(raw: Record<string, unknown>): CommentEvidence {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    imagePath: raw.imagePath as string,
    ocrText: (raw.ocrText as string) ?? '',
    source: raw.source as EvidenceSource,
    platform: (raw.platform as string) ?? '',
    createdAt: raw.createdAt as string,
  };
}

export function evidenceInsert(input: {
  leadId: string;
  imagePath: string;
  ocrText?: string;
  source?: EvidenceSource;
  platform?: string;
  /** 证据幂等键（T-AC-006：内容键+评论键；空值不参与幂等判定——手工证据永远落库） */
  dedupeKey?: string;
}): CommentEvidence {
  const d = getDb();
  const record: CommentEvidence = {
    id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    leadId: input.leadId,
    imagePath: input.imagePath,
    ocrText: (input.ocrText ?? '').slice(0, 500),
    source: input.source ?? 'manual',
    platform: input.platform ?? '',
    createdAt: new Date().toISOString(),
  };
  d.prepare(`
    INSERT INTO comment_evidence (id, lead_id, image_path, ocr_text, source, platform, created_at, dedupe_key)
    VALUES (@id, @leadId, @imagePath, @ocrText, @source, @platform, @createdAt, @dedupeKey)
  `).run({ ...record, dedupeKey: input.dedupeKey ?? null });
  return record;
}

/**
 * 证据幂等判定（T-AC-006）：同线索下同内容键+评论键的证据已存在 → true。
 * 存量证据 dedupe_key 为 NULL，天然不参与幂等判定。
 */
export function evidenceDedupeHit(leadId: string, dedupeKey: string): boolean {
  const d = getDb();
  const row = d
    .prepare('SELECT id FROM comment_evidence WHERE lead_id = ? AND dedupe_key = ? LIMIT 1')
    .get(leadId, dedupeKey);
  return Boolean(row);
}

/** 单条证据读取（服务层删文件前校验用） */
export function evidenceGet(id: string): CommentEvidence | null {
  const d = getDb();
  const row = d.prepare(`${EVIDENCE_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? parseEvidenceRow(row) : null;
}

export function evidenceListByLead(leadId: string): CommentEvidence[] {
  const d = getDb();
  const rows = d
    .prepare(`${EVIDENCE_SELECT} WHERE lead_id = ? ORDER BY created_at DESC`)
    .all(leadId) as Record<string, unknown>[];
  return rows.map(parseEvidenceRow);
}

/** 删除证据记录（图片文件由服务层负责删除，此处仅删库） */
export function evidenceRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM comment_evidence WHERE id = ?').run(id);
}

const FOLLOWUP_SELECT = `
  SELECT id, lead_id AS leadId, note, next_at AS nextAt,
         done, created_at AS createdAt, done_at AS doneAt
  FROM lead_followups
`;

function parseFollowUpRow(raw: Record<string, unknown>): FollowUpRecord {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    note: raw.note as string,
    nextAt: (raw.nextAt ?? null) as string | null,
    done: Number(raw.done ?? 0) === 1,
    createdAt: raw.createdAt as string,
    doneAt: (raw.doneAt ?? null) as string | null,
  };
}

export function followupInsert(input: {
  leadId: string;
  note: string;
  nextAt?: string | null;
}): FollowUpRecord {
  const d = getDb();
  const record: FollowUpRecord = {
    id: `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    leadId: input.leadId,
    note: input.note.trim().slice(0, 300),
    nextAt: input.nextAt ?? null,
    done: false,
    createdAt: new Date().toISOString(),
    doneAt: null,
  };
  if (!record.note) throw new Error('跟进备注不能为空');
  d.prepare(`
    INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at, done_at)
    VALUES (@id, @leadId, @note, @nextAt, 0, @createdAt, NULL)
  `).run(record);
  return record;
}

export function followupListByLead(leadId: string): FollowUpRecord[] {
  const d = getDb();
  const rows = d
    .prepare(`${FOLLOWUP_SELECT} WHERE lead_id = ? ORDER BY created_at DESC`)
    .all(leadId) as Record<string, unknown>[];
  return rows.map(parseFollowUpRow);
}

/** 到期/逾期跟进清单：done=0 且 next_at 非空，按 next_at 升序（最早到期最前） */
export function followupListDue(): FollowUpRecord[] {
  const d = getDb();
  const rows = d
    .prepare(`${FOLLOWUP_SELECT} WHERE done = 0 AND next_at IS NOT NULL ORDER BY next_at ASC`)
    .all() as Record<string, unknown>[];
  return rows.map(parseFollowUpRow);
}

export function followupComplete(id: string): FollowUpRecord {
  const d = getDb();
  const now = new Date().toISOString();
  const res = d
    .prepare('UPDATE lead_followups SET done = 1, done_at = @doneAt WHERE id = @id AND done = 0')
    .run({ doneAt: now, id });
  if (res.changes === 0) throw new Error(`跟进 ${id} 不存在或已完成`);
  const row = d.prepare(`${FOLLOWUP_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new Error(`跟进 ${id} 读取失败`);
  return parseFollowUpRow(row);
}

export function followupRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM lead_followups WHERE id = ?').run(id);
}
