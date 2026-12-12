/**
 * FR-E9 入库去重网关与软合并事务（设计：docs/需求/6-线索去重.html §四/§五，T-E9-005）。
 * 三条入库口（线索池推 CRM / 评论线索导入 / 手动 Agent 新建）统一过 leadDedupGate：
 * 未命中正常建档；中低置信命中进 lead_dupes 复核队列（不静默创建第二条正式记录）；
 * 精确键命中（ADR-0008）自动软合并——被并记录保留行（ADR-0007），全程落档可撤销。
 */

import { getDb } from './connection';
import { recordAudit } from './audit';
import { logEvent } from '../log/logger';
import { leadList, leadGet, leadUpdate, leadUpsert, type LeadInsert } from './leads';
import { leadDupeInsert, leadDupeGet, leadDupeSetStatus, mergeLogInsert, mergeLogGetById } from './lead-dupes';
import {
  leadDedupCheck,
  DEFAULT_DEDUP_RULE_CONFIG,
  type DedupCandidateInput,
  type DedupExistingLead,
  type DedupRuleConfig,
} from '../../shared/lead/lead-dedup';
import type { LeadCandidate, LeadDuplicateMatch, MergeLogEntry } from '../../shared/contract/lead';
import { normalizePhone } from '../../shared/lead/lead-normalize';

/** 生成 id 用（dupe/merge 前缀；与 b2b/shared.uid 同构，db 层不反向依赖 b2b） */
const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** LeadInsert → 检测候选（评论线索导入 / 手动建档入口用） */
export function candidateFromLeadInsert(row: LeadInsert): LeadCandidate {
  return {
    company: row.name ?? '',
    contacts: row.phone ? [row.phone] : [],
    region: '',
    signals: [],
    evidence: '',
    url: '',
    hits: 0,
  };
}

export interface LeadGateInput extends DedupCandidateInput {
  /** 未命中时执行的建档行（同事务内插入，并随 identity 落库） */
  row: LeadInsert;
}

export interface GateResult {
  action: 'insert' | 'queued' | 'auto-merged';
  /** insert：新档 id；auto-merged：masterId（同 masterId） */
  leadId?: string;
  /** auto-merged：新插入后被并记录的 id（保留行，mergedInto 指向主记录） */
  slaveId?: string;
  masterId?: string;
  dupeId?: string;
  match?: LeadDuplicateMatch;
}

function loadExistingLeads(): DedupExistingLead[] {
  return leadList({ includeMerged: true }).map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    identity: r.identity,
    mergedInto: r.mergedInto,
  }));
}

/**
 * 入库去重网关（同事务）：检测 → 分流。
 * - 无命中：正常建档（identity 随行落库）
 * - review：候选进 lead_dupes（pending），不建档
 * - auto-merge：先建档为被并记录，再软合并进主记录；lead_dupes 记 status=merged（自动 ≠ 免追溯）
 */
export function leadDedupGate(input: LeadGateInput, config: DedupRuleConfig = DEFAULT_DEDUP_RULE_CONFIG): GateResult {
  const d = getDb();
  const check = leadDedupCheck(input, loadExistingLeads(), config);

  const run = d.transaction((): GateResult => {
    if (!check.match) {
      const id = leadUpsert(input.row);
      leadUpdate(id, { identity: check.identity });
      return { action: 'insert', leadId: id };
    }
    if (check.disposition === 'review') {
      const dupe = leadDupeInsert({
        id: uid('dupe'),
        candidate: input.candidate,
        matchedLeadId: check.match.matchedLeadId,
        match: check.match,
        status: 'pending',
      });
      return { action: 'queued', dupeId: dupe.id, masterId: check.match.matchedLeadId, match: check.match };
    }
    // auto-merge：新行先落库（软合并保留被并记录），再并入主记录
    const slaveId = leadUpsert(input.row);
    leadUpdate(slaveId, { identity: check.identity });
    const masterId = check.match.matchedLeadId;
    const dupe = leadDupeInsert({
      id: uid('dupe'),
      candidate: input.candidate,
      matchedLeadId: masterId,
      match: check.match,
      status: 'pending',
    });
    mergeLeadPair(masterId, slaveId, { dupeId: dupe.id });
    return { action: 'auto-merged', leadId: masterId, masterId, slaveId, dupeId: dupe.id, match: check.match };
  });
  const result = run();
  // v2 全局日志：去重闸门决策留痕（核心业务分支：insert/queued/auto-merged；biz=产物线索id）
  const decisionBiz = result.leadId ?? result.masterId ?? '';
  logEvent('INFO', 'DB-LEAD-GATE', 'leadDedupGate', {
    action: result.action, leadId: result.leadId ?? '', masterId: result.masterId ?? '',
    dupeId: result.dupeId ?? '', disposition: check.disposition ?? '',
    match: check.match ? { matchedLeadId: check.match.matchedLeadId, confidence: check.match.confidence, ruleLevel: check.match.ruleLevel } : null,
  }, undefined, undefined, [decisionBiz, result.masterId ?? ''].filter(Boolean).join(','));
  return result;
}

/**
 * 软合并（ADR-0007，单事务）：被并记录保留行 + merged_into 指针。
 * - 字段只补空不覆盖；补写字段在 fieldSources 记来源（FR-E9.2 字段来源可追溯）
 * - tickets / contracts / comment_leads.imported_lead_id 指针迁移到主记录（relationMoves 留档）
 * - 被并记录质量标签置 duplicate；lead_dupes 置 merged
 * 撤销由 undoMerge 按 merge_log 回放（T-E9-006）。
 */
export function mergeLeadPair(
  masterId: string,
  slaveId: string,
  opts: { dupeId?: string; by?: string; note?: string } = {}
): MergeLogEntry {
  if (masterId === slaveId) throw new Error('主记录与被并记录相同，不能合并');
  const master = leadGet(masterId);
  const slave = leadGet(slaveId);
  if (!master || !slave) throw new Error('合并的线索不存在');
  if (master.mergedInto) throw new Error(`主记录 ${masterId} 已被并入 ${master.mergedInto}，不能再作为主记录`);
  if (slave.mergedInto) throw new Error(`被并记录 ${slaveId} 已被并入 ${slave.mergedInto}`);

  const d = getDb();
  const run = d.transaction((): MergeLogEntry => {
    // 字段补空：phone / demand / budget（主记录为空且被并有值时补写）
    const fieldSources: Record<string, string> = {};
    const patch: Partial<LeadInsert> = {};
    if (!master.phone && slave.phone) {
      patch.phone = slave.phone;
      fieldSources.phone = slaveId;
    }
    if (!master.demand && slave.demand) {
      patch.demand = slave.demand;
      fieldSources.demand = slaveId;
    }
    if (!master.budget && slave.budget) {
      patch.budget = slave.budget;
      fieldSources.budget = slaveId;
    }
    if (Object.keys(patch).length > 0) leadUpdate(masterId, patch);

    // 关系迁移：指针全部迁往主记录，迁移行 id 留档（撤销按 ids 精确回迁）
    const move = (table: string, column: string) => {
      const movedIds = (
        d.prepare(`SELECT id FROM ${table} WHERE ${column} = ?`).all(slaveId) as Array<{ id: string }>
      ).map((r) => r.id);
      if (movedIds.length === 0) return null;
      d.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(masterId, slaveId);
      return { table, fromLeadId: slaveId, toLeadId: masterId, rows: movedIds.length, ids: movedIds };
    };
    const relationMoves = [
      move('tickets', 'lead_id'),
      move('contracts', 'lead_id'),
      move('comment_leads', 'imported_lead_id'),
    ].filter((m): m is NonNullable<typeof m> => m !== null);

    // 被并记录：保留行 + 指针 + 质量标签置 duplicate（评估/复核历史只读保留）
    const slaveQualityLabel = slave.quality.label;
    const quality = { ...slave.quality, label: 'duplicate' as const };
    leadUpdate(slaveId, { mergedInto: masterId, quality });

    const entry = mergeLogInsert({
      id: uid('merge'),
      masterId,
      slaveId,
      dupeId: opts.dupeId,
      fieldSources,
      relationMoves,
      slaveQualityLabel,
      op: 'merge',
      by: opts.by ?? 'user',
      note: opts.note,
    });
    if (opts.dupeId) leadDupeSetStatus(opts.dupeId, 'merged');
    return entry;
  });
  const entry = run();
  recordAudit({
    action: 'merge',
    entityType: 'lead',
    entityId: masterId,
    operationId: entry.id,
    beforeSummary: { slaveId, slaveQualityLabel: 'merged-before' },
    afterSummary: { masterId, slaveId, fieldSources: entry.fieldSources, movedRelations: entry.relationMoves.length },
  });
  // v2 全局日志：软合并留痕（业务链主线 biz=主线索id+被并线索id，可撤销回放）
  logEvent('INFO', 'DB-LEAD-GATE', 'mergeLeadPair', {
    mergeId: entry.id, masterId, slaveId, movedRelations: entry.relationMoves.length,
  }, undefined, undefined, [masterId, slaveId].filter(Boolean).join(','));
  return entry;
}

/**
 * 撤销合并（ADR-0007 回放，单事务）：按 merge_log 的 merge 行恢复合并前关系——
 * 指针按 ids 迁回、补写字段还原为空（合并时只补空，故撤销即清空）、被并记录
 * merged_into 清除并恢复原质量标签、lead_dupes 回 pending；追加 undo 日志行。
 */
export function undoMerge(mergeId: string, opts: { by?: string; note?: string } = {}): MergeLogEntry {
  const d = getDb();
  const run = d.transaction((): MergeLogEntry => {
    const merge = mergeLogGetById(mergeId);
    if (!merge) throw new Error(`合并日志 ${mergeId} 不存在`);
    if (merge.op !== 'merge') throw new Error('只能按 merge 日志行撤销');
    const slave = leadGet(merge.slaveId);
    if (!slave) throw new Error(`被并记录 ${merge.slaveId} 不存在`);
    if (slave.mergedInto !== merge.masterId) throw new Error('该合并已被撤销或主被并关系已变更');

    // 字段还原：合并时只补空，撤销即还原为空
    const revertPatch: Record<string, unknown> = {};
    for (const field of Object.keys(merge.fieldSources)) {
      revertPatch[field] = field === 'budget' ? 0 : '';
    }
    if (Object.keys(revertPatch).length > 0) leadUpdate(merge.masterId, revertPatch);

    // 指针精确回迁（按日志中的行 id）
    const undoMoves = merge.relationMoves.map((m) => {
      let rows = 0;
      for (const rid of m.ids) {
        const col = m.table === 'comment_leads' ? 'imported_lead_id' : 'lead_id';
        const res = d.prepare(`UPDATE ${m.table} SET ${col} = ? WHERE id = ?`).run(m.fromLeadId, rid);
        rows += res.changes;
      }
      return { ...m, rows, fromLeadId: m.toLeadId, toLeadId: m.fromLeadId };
    });

    // 被并记录恢复：清指针 + 恢复原质量标签
    const quality = { ...slave.quality, label: merge.slaveQualityLabel ?? 'pending' };
    leadUpdate(merge.slaveId, { mergedInto: null, quality });

    const entry = mergeLogInsert({
      id: uid('merge'),
      masterId: merge.masterId,
      slaveId: merge.slaveId,
      dupeId: merge.dupeId,
      fieldSources: merge.fieldSources,
      relationMoves: undoMoves,
      op: 'undo',
      by: opts.by ?? 'user',
      note: opts.note,
    });
    if (merge.dupeId) leadDupeSetStatus(merge.dupeId, 'pending');
    return entry;
  });
  const entry = run();
  recordAudit({
    action: 'undo-merge',
    entityType: 'lead',
    entityId: entry.masterId,
    operationId: entry.id,
    beforeSummary: { mergedInto: entry.slaveId },
    afterSummary: { restored: entry.slaveId, movedRelations: entry.relationMoves.length },
  });
  // v2 全局日志：撤销合并留痕（业务链主线 biz=主线索id+被并线索id）
  logEvent('INFO', 'DB-LEAD-GATE', 'undoMerge', {
    mergeId: entry.id, masterId: entry.masterId, slaveId: entry.slaveId,
    restoredRelations: entry.relationMoves.length,
  }, undefined, undefined, [entry.masterId, entry.slaveId].filter(Boolean).join(','));
  return entry;
}

/**
 * 检测队列处置：merge = 按候选建档（临时 id）并软合并进匹配主记录；dismiss = 误报忽略。
 * 仅 pending 状态可处置。
 */
export function leadDupeResolve(id: string, action: 'merge' | 'dismiss'): void {
  const dupe = leadDupeGet(id);
  if (!dupe) throw new Error(`检测记录 ${id} 不存在`);
  if (dupe.status !== 'pending') throw new Error(`检测记录已处置（${dupe.status}）`);
  if (action === 'dismiss') {
    leadDupeSetStatus(id, 'dismissed');
    // v2 全局日志：误报忽略留痕（biz=检测id+匹配主线索id）
    logEvent('INFO', 'DB-LEAD-GATE', 'leadDupeResolve', {
      id, action, matchedLeadId: dupe.matchedLeadId,
    }, undefined, undefined, [id, dupe.matchedLeadId].filter(Boolean).join(','));
    return;
  }
  const master = leadGet(dupe.matchedLeadId);
  if (!master) throw new Error(`匹配主记录 ${dupe.matchedLeadId} 不存在`);
  if (master.mergedInto) throw new Error(`匹配主记录已被并入 ${master.mergedInto}，请先撤销该合并`);
  const phones = dupe.candidate.contacts.map(normalizePhone).filter((c) => /^\d+$/.test(c));
  const row: LeadInsert = {
    id: uid('dupelead'),
    name: dupe.candidate.company,
    phone: phones[0] ?? '',
    source: 'manual',
    grade: 'C',
    demand: '',
    budget: 0,
    status: 'Following',
  };
  const newLeadId = leadUpsert(row);
  mergeLeadPair(dupe.matchedLeadId, newLeadId, { dupeId: id, by: 'user', note: '复核队列确认合并' });
  // v2 全局日志：复核确认合并留痕（biz=检测id+主线索id+新线索id；mergeLeadPair/leadUpsert 各自另有明细）
  logEvent('INFO', 'DB-LEAD-GATE', 'leadDupeResolve', {
    id, action, matchedLeadId: dupe.matchedLeadId, newLeadId,
  }, undefined, undefined, [id, dupe.matchedLeadId, newLeadId].filter(Boolean).join(','));
}
