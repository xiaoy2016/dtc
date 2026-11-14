/**
 * FR-E9 入库去重网关与软合并事务（设计：docs/需求/6-线索去重.html §四/§五，T-E9-005）。
 * 三条入库口（线索池推 CRM / 评论线索导入 / 手动 Agent 新建）统一过 leadDedupGate：
 * 未命中正常建档；中低置信命中进 lead_dupes 复核队列（不静默创建第二条正式记录）；
 * 精确键命中（ADR-0008）自动软合并——被并记录保留行（ADR-0007），全程落档可撤销。
 */

import { getDb } from './connection';
import { leadList, leadGet, leadUpdate, leadUpsert, type LeadInsert } from './leads';
import { leadDupeInsert, leadDupeSetStatus, mergeLogInsert } from './lead-dupes';
import {
  leadDedupCheck,
  DEFAULT_DEDUP_RULE_CONFIG,
  type DedupCandidateInput,
  type DedupExistingLead,
  type DedupRuleConfig,
} from '../../shared/lead-dedup';
import type { LeadCandidate, LeadDuplicateMatch, MergeLogEntry } from '../../shared/contract';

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
  return run();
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

    // 关系迁移：指针全部迁往主记录，迁移明细留档（撤销回放依据）
    const move = (table: string, column: string): { table: string; fromLeadId: string; toLeadId: string; rows: number } => {
      const res = d
        .prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`)
        .run(masterId, slaveId);
      return { table, fromLeadId: slaveId, toLeadId: masterId, rows: res.changes };
    };
    const relationMoves = [
      move('tickets', 'lead_id'),
      move('contracts', 'lead_id'),
      move('comment_leads', 'imported_lead_id'),
    ].filter((m) => m.rows > 0);

    // 被并记录：保留行 + 指针 + 质量标签置 duplicate（评估/复核历史只读保留）
    const quality = { ...slave.quality, label: 'duplicate' as const };
    leadUpdate(slaveId, { mergedInto: masterId, quality });

    const entry = mergeLogInsert({
      id: uid('merge'),
      masterId,
      slaveId,
      dupeId: opts.dupeId,
      fieldSources,
      relationMoves,
      op: 'merge',
      by: opts.by ?? 'user',
      note: opts.note,
    });
    if (opts.dupeId) leadDupeSetStatus(opts.dupeId, 'merged');
    return entry;
  });
  return run();
}
