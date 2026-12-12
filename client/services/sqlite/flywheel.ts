/**
 * SQLite 数据层 —— 飞轮域（v17.8 Skill 驱动闭环）：
 * 采集快照（source_snapshots）/ 转化判断（conversion_assessments）/ 飞轮经验（flywheel_experience）。
 * 此前实现内嵌在 MCP 工具层（手写 SQL）；接口统一后收口为本文件唯一实现，
 * 供 MCP 适配层与未来 IPC 通道共用。审计统一走 audit_log（action=域操作名，actor=agent）。
 */
import { randomUUID } from 'node:crypto';
import { getDb } from './connection';
import { recordAudit } from './audit';

/* ------------------------------ 表守卫 ------------------------------ */

/** 飞轮四表存在守卫 + v18.1 存量库 subject_ref 幂等补列（与 v19 迁移同 DDL） */
export function requireFlywheelTables(): void {
  const d = getDb();
  const row = d.prepare(
    `SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'
      AND name IN ('source_snapshots','conversion_assessments','action_tasks','flywheel_experience')`
  ).get() as { c: number } | undefined;
  if (!row || row.c !== 4) {
    throw new Error('飞轮表尚未创建（需启动智客客户端完成 v18 迁移后再试，或客户端版本过旧）');
  }
  const cols = d.prepare('PRAGMA table_info(conversion_assessments)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'subject_ref')) {
    d.exec(`ALTER TABLE conversion_assessments ADD COLUMN subject_ref TEXT NOT NULL DEFAULT ''`);
  }
}

/* ------------------------------ 采集快照 ------------------------------ */

function parseJson(raw: unknown, fallback: unknown): unknown {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw as string);
  } catch {
    return fallback;
  }
}

function jsonArg(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v ?? []);
}

export function mapSnapshotRow(r: Record<string, unknown>) {
  return {
    id: r.id, campaignId: r.campaign_id, platform: r.platform, sourceUrl: r.source_url,
    sourceTitle: r.source_title, sourceType: r.source_type, taskId: r.task_id,
    datasetId: r.dataset_id, ruleId: r.rule_id, contentSample: r.content_sample,
    contentCount: r.content_count, snapshotJson: parseJson(r.snapshot_json, []),
    capturedAt: r.captured_at, createdAt: r.created_at,
  };
}

/** 固化采集快照与明确来源（platform + sourceUrl 必填）；返回 snapshotId */
export function snapshotSave(input: {
  platform: string;
  sourceUrl: string;
  sourceTitle?: string;
  sourceType?: string;
  taskId?: string;
  datasetId?: string;
  ruleId?: string;
  campaignId?: string;
  contentSample?: string;
  contentCount?: number;
  snapshotJson?: unknown;
  capturedAt?: string;
}): { snapshotId: string; created: boolean } {
  const d = getDb();
  requireFlywheelTables();
  const id = `snap-${randomUUID()}`;
  const at = new Date().toISOString();
  d.prepare(
    `INSERT INTO source_snapshots
      (id, campaign_id, platform, source_url, source_title, source_type, task_id, dataset_id,
       rule_id, content_sample, content_count, snapshot_json, captured_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, String(input.campaignId ?? ''), input.platform, input.sourceUrl,
    String(input.sourceTitle ?? ''), String(input.sourceType ?? 'social'),
    String(input.taskId ?? ''), String(input.datasetId ?? ''), String(input.ruleId ?? ''),
    String(input.contentSample ?? '').slice(0, 600), Number(input.contentCount) || 0,
    jsonArg(input.snapshotJson),
    input.capturedAt?.trim() ? input.capturedAt.trim() : at,
    at,
  );
  recordAudit({
    actor: 'agent',
    entry: 'agent',
    action: 'snapshot_save',
    entityType: 'source_snapshot',
    entityId: id,
    afterSummary: { detail: `${input.platform} ${input.sourceUrl}` },
  });
  return { snapshotId: id, created: true };
}

/** 查询采集快照（campaignId/platform/taskId 过滤，时间倒序） */
export function snapshotList(query: {
  campaignId?: string;
  platform?: string;
  taskId?: string;
  limit?: number;
} = {}): Array<ReturnType<typeof mapSnapshotRow>> {
  const d = getDb();
  requireFlywheelTables();
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  for (const [key, col] of [['campaignId', 'campaign_id'], ['platform', 'platform'], ['taskId', 'task_id']] as const) {
    const v = query[key];
    if (typeof v === 'string' && v.trim()) { clauses.push(`${col} = ?`); params.push(v.trim()); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 500);
  const rows = d.prepare(`SELECT * FROM source_snapshots ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Array<Record<string, unknown>>;
  return rows.map(mapSnapshotRow);
}

/* ------------------------------ 转化判断 ------------------------------ */

/** 转化判断留痕（三选一主体 leadId / commentLeadId / subjectRef；verdict=convert/hold/discard） */
export function assessConversion(input: {
  leadId?: string;
  commentLeadId?: string;
  subjectRef?: string;
  verdict: string;
  score?: number;
  criteriaVersion?: string;
  signals?: unknown;
  evidence?: unknown;
  excludedReasons?: unknown;
  note?: string;
  campaignId?: string;
}): { assessmentId: string; leadId?: string; commentLeadId?: string; subjectRef?: string; verdict: string } {
  const d = getDb();
  requireFlywheelTables();
  const hasLead = typeof input.leadId === 'string' && input.leadId.trim() !== '';
  const hasComment = typeof input.commentLeadId === 'string' && input.commentLeadId.trim() !== '';
  const hasSubject = typeof input.subjectRef === 'string' && input.subjectRef.trim() !== '';
  if (Number(hasLead) + Number(hasComment) + Number(hasSubject) !== 1) {
    throw new Error('leadId / commentLeadId / subjectRef 必须三选一');
  }
  const verdict = String(input.verdict ?? '');
  if (!['convert', 'hold', 'discard'].includes(verdict)) {
    throw new Error('verdict 仅允许 convert / hold / discard');
  }
  let leadId = '';
  let commentLeadId = '';
  let subjectRef = '';
  let entityId = '';
  let entityType = '';
  if (hasLead) {
    leadId = input.leadId!.trim();
    entityId = leadId;
    entityType = 'lead';
    if (!d.prepare('SELECT 1 FROM leads WHERE id = ?').get(leadId)) throw new Error(`leads ${leadId} 不存在`);
  } else if (hasComment) {
    commentLeadId = input.commentLeadId!.trim();
    entityId = commentLeadId;
    entityType = 'lead';
    if (!d.prepare('SELECT 1 FROM comment_leads WHERE id = ?').get(commentLeadId)) {
      throw new Error(`comment_leads ${commentLeadId} 不存在`);
    }
  } else {
    subjectRef = input.subjectRef!.trim();
    entityId = subjectRef;
    entityType = 'content';
  }
  const aid = `assess-${randomUUID()}`;
  d.prepare(
    `INSERT INTO conversion_assessments
      (id, campaign_id, lead_id, comment_lead_id, subject_ref, verdict, score, criteria_version,
       signals, evidence, excluded_reasons, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    aid, String(input.campaignId ?? ''), leadId, commentLeadId, subjectRef,
    verdict, Number(input.score) || 0, String(input.criteriaVersion ?? 'v1'),
    jsonArg(input.signals), jsonArg(input.evidence), jsonArg(input.excludedReasons),
    String(input.note ?? ''), new Date().toISOString(),
  );
  recordAudit({
    actor: 'agent',
    entry: 'agent',
    action: 'assess_conversion',
    entityType,
    entityId,
    afterSummary: { detail: `verdict=${verdict} score=${Number(input.score) || 0}` },
  });
  return {
    assessmentId: aid,
    ...(hasLead ? { leadId } : hasComment ? { commentLeadId } : { subjectRef }),
    verdict,
  };
}

/* ------------------------------ 飞轮经验 ------------------------------ */

export const EXPERIENCE_CATEGORIES = ['source', 'judgment', 'script', 'task', 'timing'] as const;
export type ExperienceCategory = (typeof EXPERIENCE_CATEGORIES)[number];

export function mapExperienceRow(r: Record<string, unknown>) {
  return {
    id: r.id, campaignId: r.campaign_id, round: r.round, category: r.category,
    platform: r.platform, pattern: r.pattern, lesson: r.lesson, verdict: r.verdict,
    confidence: r.confidence, evidenceRefs: parseJson(r.evidence_refs, []),
    appliedCount: r.applied_count, createdAt: r.created_at,
  };
}

/** 沉淀飞轮经验（category=source/judgment/script/task/timing） */
export function experienceRecord(input: {
  category: string;
  pattern: string;
  lesson: string;
  campaignId?: string;
  round?: number;
  platform?: string;
  verdict?: string;
  confidence?: number;
  evidenceRefs?: unknown;
}): { experienceId: string; created: boolean } {
  const d = getDb();
  requireFlywheelTables();
  const category = String(input.category ?? '');
  if (!EXPERIENCE_CATEGORIES.includes(category as ExperienceCategory)) {
    throw new Error('category 仅允许 source / judgment / script / task / timing');
  }
  const id = `exp-${randomUUID()}`;
  d.prepare(
    `INSERT INTO flywheel_experience
      (id, campaign_id, round, category, platform, pattern, lesson, verdict,
       confidence, evidence_refs, applied_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id, String(input.campaignId ?? ''), Number(input.round) || 1, category,
    String(input.platform ?? ''), input.pattern, input.lesson, String(input.verdict ?? ''),
    Math.min(Math.max(Number(input.confidence) || 0, 0), 1), jsonArg(input.evidenceRefs),
    new Date().toISOString(),
  );
  recordAudit({
    actor: 'agent',
    entry: 'agent',
    action: 'record_experience',
    entityType: 'flywheel_experience',
    entityId: id,
    afterSummary: { detail: `${category}: ${input.pattern.slice(0, 80)}` },
  });
  return { experienceId: id, created: true };
}

/** 读取飞轮经验（下一轮开工第一步；confidence 倒序） */
export function experienceList(query: {
  category?: string;
  campaignId?: string;
  minConfidence?: number;
  limit?: number;
} = {}): Array<ReturnType<typeof mapExperienceRow>> {
  const d = getDb();
  requireFlywheelTables();
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  for (const [key, col] of [['category', 'category'], ['campaignId', 'campaign_id']] as const) {
    const v = query[key];
    if (typeof v === 'string' && v.trim()) { clauses.push(`${col} = ?`); params.push(v.trim()); }
  }
  if (Number.isFinite(Number(query.minConfidence)) && Number(query.minConfidence) > 0) {
    clauses.push('confidence >= ?');
    params.push(Number(query.minConfidence));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
  const rows = d.prepare(
    `SELECT * FROM flywheel_experience ${where} ORDER BY confidence DESC, created_at DESC LIMIT ?`
  ).all(...params, limit) as Array<Record<string, unknown>>;
  return rows.map(mapExperienceRow);
}
