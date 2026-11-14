/**
 * SQLite 数据层 —— FR-E9 线索去重与合并（lead_dupes 检测队列 + merge_log 合并日志）。
 * 设计：docs/需求/6-线索去重.html；ADR-0007 软合并（被并记录保留行 + 指针）。
 */

import { getDb, safeParse } from './connection';
import type { LeadCandidate, LeadDupe, LeadDupeStatus, LeadDuplicateMatch, LeadQualityLabel, MergeLogEntry } from '../../shared/contract';

/* --------------------------- lead_dupes 检测队列 --------------------------- */

function mapDupeRow(r: Record<string, unknown>): LeadDupe {
  return {
    id: r.id as string,
    candidate: safeParse((r.candidate as string) ?? '{}', {} as LeadCandidate),
    matchedLeadId: r.matched_lead_id as string,
    match: safeParse((r.match as string) ?? '{}', {} as LeadDuplicateMatch),
    status: r.status as LeadDupeStatus,
    createdAt: r.created_at as string,
    resolvedAt: (r.resolved_at as string) || undefined,
  };
}

/** 候选进队列（重复检测命中即写；自动合并路径以 status='merged' 落档，自动 ≠ 免追溯） */
export function leadDupeInsert(
  input: Omit<LeadDupe, 'createdAt' | 'resolvedAt'>
): LeadDupe {
  const d = getDb();
  const row: LeadDupe = { ...input, createdAt: new Date().toISOString() };
  d.prepare(
    `INSERT INTO lead_dupes (id, candidate, matched_lead_id, match, status, created_at)
     VALUES (@id, @candidate, @matchedLeadId, @match, @status, @createdAt)`
  ).run({
    id: row.id,
    candidate: JSON.stringify(row.candidate),
    matchedLeadId: row.matchedLeadId,
    match: JSON.stringify(row.match),
    status: row.status,
    createdAt: row.createdAt,
  });
  return row;
}

export function leadDupeList(query: { status?: LeadDupeStatus } = {}): LeadDupe[] {
  const d = getDb();
  const where = query.status ? 'WHERE status = @status' : '';
  const rows = d
    .prepare(
      `SELECT id, candidate, matched_lead_id, match, status, created_at, resolved_at
       FROM lead_dupes ${where} ORDER BY created_at DESC`
    )
    .all(query.status ? { status: query.status } : {}) as Array<Record<string, unknown>>;
  return rows.map(mapDupeRow);
}

export function leadDupeGet(id: string): LeadDupe | null {
  const d = getDb();
  const row = d
    .prepare(
      `SELECT id, candidate, matched_lead_id, match, status, created_at, resolved_at
       FROM lead_dupes WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapDupeRow(row) : null;
}

/** 队列状态流转：pending → merged / dismissed 置 resolved_at；merged/dismissed → pending 撤销回队（清 resolved_at） */
export function leadDupeSetStatus(id: string, status: LeadDupeStatus): void {
  const d = getDb();
  const resolvedAt = status === 'pending' ? null : new Date().toISOString();
  const res = d
    .prepare(
      `UPDATE lead_dupes SET status = @status, resolved_at = @resolvedAt WHERE id = @id`
    )
    .run({ id, status, resolvedAt });
  if (res.changes === 0) throw new Error(`检测记录 ${id} 不存在`);
}

/* ------------------------------ merge_log 合并日志 ------------------------------ */

function mapLogRow(r: Record<string, unknown>): MergeLogEntry {
  return {
    id: r.id as string,
    masterId: r.master_id as string,
    slaveId: r.slave_id as string,
    dupeId: (r.dupe_id as string) || undefined,
    fieldSources: safeParse((r.field_sources as string) ?? '{}', {}),
    relationMoves: safeParse((r.relation_moves as string) ?? '[]', []),
    slaveQualityLabel: (r.slave_quality_label as LeadQualityLabel) || undefined,
    op: r.op as 'merge' | 'undo',
    by: r.by as string,
    at: r.at as string,
    note: (r.note as string) || undefined,
  };
}

/** 追加一条日志（merge/undo 各记一行；append-only，不更新旧行） */
export function mergeLogInsert(entry: Omit<MergeLogEntry, 'at'> & { at?: string }): MergeLogEntry {
  const d = getDb();
  const row: MergeLogEntry = { ...entry, at: entry.at ?? new Date().toISOString() };
  d.prepare(
    `INSERT INTO merge_log (id, master_id, slave_id, dupe_id, field_sources, relation_moves, slave_quality_label, op, by, at, note)
     VALUES (@id, @masterId, @slaveId, @dupeId, @fieldSources, @relationMoves, @slaveQualityLabel, @op, @by, @at, @note)`
  ).run({
    id: row.id,
    masterId: row.masterId,
    slaveId: row.slaveId,
    dupeId: row.dupeId ?? null,
    fieldSources: JSON.stringify(row.fieldSources),
    relationMoves: JSON.stringify(row.relationMoves),
    slaveQualityLabel: row.slaveQualityLabel ?? null,
    op: row.op,
    by: row.by,
    at: row.at,
    note: row.note ?? null,
  });
  return row;
}

export function mergeLogList(query: { masterId?: string; slaveId?: string; op?: 'merge' | 'undo' } = {}): MergeLogEntry[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.masterId) {
    clauses.push('master_id = @masterId');
    params.masterId = query.masterId;
  }
  if (query.slaveId) {
    clauses.push('slave_id = @slaveId');
    params.slaveId = query.slaveId;
  }
  if (query.op) {
    clauses.push('op = @op');
    params.op = query.op;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d
    .prepare(
      `SELECT id, master_id, slave_id, dupe_id, field_sources, relation_moves, slave_quality_label, op, by, at, note
       FROM merge_log ${where} ORDER BY at DESC, rowid DESC`
    )
    .all(params) as Array<Record<string, unknown>>;
  return rows.map(mapLogRow);
}

/** 按 id 单读日志行 */
export function mergeLogGetById(id: string): MergeLogEntry | null {
  const d = getDb();
  const row = d
    .prepare(
      `SELECT id, master_id, slave_id, dupe_id, field_sources, relation_moves, slave_quality_label, op, by, at, note
       FROM merge_log WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapLogRow(row) : null;
}

/** 取一对主被并记录最近一次未撤销的 merge 行（撤销入口用）；无则返回 null */
export function mergeLogGetActiveMerge(masterId: string, slaveId: string): MergeLogEntry | null {
  const logs = mergeLogList({ masterId, slaveId });
  // at DESC：最近一条 undo 或 merge 决定当前状态
  return logs.find((l) => l.op === 'merge') ?? null;
}
