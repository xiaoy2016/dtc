/**
 * IPC core · 线索域 —— 唯一实现入口（校验 → services/sqlite → 结果）。
 *
 * 接口统一架构（2026-12-11）：IPC handler 与 MCP 工具层都只做「形状适配」，
 * 业务语义全部收口在 core + service。本文件两类导出：
 *   - coreLead*（IPC 通道）：入参为渲染层包装形状，校验复用 validator/；
 *   - coreLeadCreate/Patch/AddFollowup/Detail/StrategyStep（MCP-only）：
 *     入参为平铺形状。未来开 IPC 通道时直接复用，不必再写第二份实现。
 */
import {
  leadList, leadGet, leadUpsert as dbLeadUpsert, leadBatchInsert, leadDupeList, leadDupeResolve,
  mergeLeadPair, undoMerge, leadUpdate, leadReviewQuality, leadRemove, leadConvertToContract,
  leadClear, leadCount, findActiveLeadByPhone, leadAddFollowup, leadFollowups,
  commentLeadRefsByLead, strategyStepUpdateDb,
} from '../../services/sqlite';
import { candidateFromLeadInsert, leadDedupGate } from '../../services/sqlite/lead-gate';
import { rpaAudit } from '../../services/collect/audit-db';
import { randomUUID } from 'node:crypto';
import type { LeadInsertInput, LeadPatchInput } from '../../shared/contract/lead';
import { LEAD_STATUS, LEAD_GRADE } from '../../shared/contract/lead';
import type { LeadUpsertResult } from '../../shared/contract/lead';
import {
  validateLeadList, validateLeadGet, validateLeadUpsert, validateLeadBatchInsert,
  validateLeadDupeList, validateLeadDupeResolve, validateLeadMerge, validateLeadUndoMerge,
  validateLeadUpdate, validateLeadReviewQuality, validateLeadRemove, validateLeadConvertToContract,
} from '../validator/leads.validator';
import { assertEnum, optStr, optNum, requireStr } from './args';

/* ------------------------------ IPC 通道（包装形状） ------------------------------ */

export function coreLeadList(args: unknown) {
  return leadList(validateLeadList(args));
}

export function coreLeadGet(args: unknown) {
  return leadGet(validateLeadGet(args).id);
}

/** 新建或更新线索（FR-E9 去重网关三态编排，原 ipc/service/leads.service.ts 收口于此） */
export function coreLeadUpsert(args: unknown): LeadUpsertResult {
  const item = validateLeadUpsert(args).item as LeadInsertInput;
  if (leadGet(item.id)) return { id: dbLeadUpsert(item) };
  const gate = leadDedupGate({ row: item, candidate: candidateFromLeadInsert(item) });
  if (gate.action === 'insert') return { id: gate.leadId ?? '' };
  if (gate.action === 'queued') {
    return { id: '', queued: true, dupeId: gate.dupeId ?? '', masterId: gate.masterId ?? '', match: gate.match };
  }
  return { id: gate.masterId ?? '', autoMerged: true, masterId: gate.masterId ?? '', dupeId: gate.dupeId ?? '', match: gate.match };
}

export function coreLeadBatchInsert(args: unknown) {
  return leadBatchInsert(validateLeadBatchInsert(args).items as LeadInsertInput[]);
}

export function coreLeadDupeList(args: unknown) {
  return leadDupeList(validateLeadDupeList(args));
}

export function coreLeadDupeResolve(args: unknown) {
  const { id, action } = validateLeadDupeResolve(args);
  return leadDupeResolve(id, action);
}

export function coreLeadMerge(args: unknown) {
  const { masterId, slaveId, opts } = validateLeadMerge(args);
  return mergeLeadPair(masterId, slaveId, opts ?? {});
}

export function coreLeadUndoMerge(args: unknown) {
  return undoMerge(validateLeadUndoMerge(args).mergeId);
}

export function coreLeadUpdate(args: unknown) {
  const { id, patch } = validateLeadUpdate(args);
  return leadUpdate(id, patch as LeadPatchInput);
}

export function coreLeadReviewQuality(args: unknown) {
  const { id, review } = validateLeadReviewQuality(args);
  return leadReviewQuality(id, review);
}

export function coreLeadRemove(args: unknown) {
  return leadRemove(validateLeadRemove(args).id);
}

export function coreLeadConvertToContract(args: unknown) {
  const { leadId, ...opts } = validateLeadConvertToContract(args);
  return leadConvertToContract({ leadId, ...opts } as Parameters<typeof leadConvertToContract>[0]);
}

export function coreLeadClear() {
  return leadClear();
}

export function coreLeadCount() {
  return leadCount();
}

/* ------------------------------ MCP-only（平铺形状） ------------------------------ */

export interface LeadCreateArgs {
  name: string;
  source: string;
  phone?: string;
  grade?: string;
  demand?: string;
  budget?: number;
  status?: string;
  suggestedReply?: string;
  initialScore?: number;
  nextFollowUp?: string;
  /** 溯源三件套（可选）：写入 rpa_audit_log trace 事件 */
  sourceTaskId?: string;
  sourceDatasetId?: string;
  sourceUrl?: string;
}

/** 向线索池新增线索（手机号重复软去重不建档；sourceRef 溯源审计） */
export function coreLeadCreate(a: Record<string, unknown>): { created: boolean; leadId?: string; duplicateOf?: { id: string; name: string; status: string }; message?: string } {
  const name = requireStr(a, 'name');
  const source = requireStr(a, 'source');
  const phone = optStr(a, 'phone') ?? '';
  assertEnum('grade', a.grade, LEAD_GRADE);
  assertEnum('status', a.status, LEAD_STATUS);
  const dup = findActiveLeadByPhone(phone);
  if (dup) {
    return { created: false, duplicateOf: dup, message: `已存在同手机号线索（${dup.name}），未重复建档` };
  }
  const id = `mcp-${randomUUID()}`;
  leadBatchInsert([{
    id,
    name,
    phone,
    source,
    grade: (a.grade as 'A' | 'B' | 'C') ?? 'B',
    demand: (a.demand as string) ?? '',
    budget: Number(a.budget) || 0,
    status: (a.status as LeadInsertInput['status']) ?? 'Valid',
    nextFollowUp: (a.nextFollowUp as string) ?? '',
    initialScore: Number(a.initialScore) || 0,
    suggestedReply: (a.suggestedReply as string) ?? '',
  }]);
  // 溯源留痕：sourceRef 三选一任意提供即写 trace 审计（zhike_trace 按 leadId 可查）
  const srcBits: string[] = [];
  if (a.sourceTaskId) srcBits.push(`taskId=${a.sourceTaskId}`);
  if (a.sourceDatasetId) srcBits.push(`datasetId=${a.sourceDatasetId}`);
  if (a.sourceUrl) srcBits.push(`url=${a.sourceUrl}`);
  if (srcBits.length > 0) {
    rpaAudit.append({
      id: `rpaudit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      runId: id,
      at: new Date().toISOString(),
      event: 'trace',
      platform: '-',
      scriptVersion: '-',
      detail: `MCP 直写 CRM 线索（来源 ${srcBits.join(' ')}）`,
    });
  }
  return { created: true, leadId: id };
}

/** 局部更新线索字段（Agent 通道；存在性校验 + 空补丁拒绝） */
export function coreLeadPatch(a: Record<string, unknown>): { updated: boolean; leadId: string } {
  const id = requireStr(a, 'id');
  assertEnum('status', a.status, LEAD_STATUS);
  assertEnum('grade', a.grade, LEAD_GRADE);
  const patch: LeadPatchInput = {};
  for (const k of ['name', 'phone', 'grade', 'demand', 'budget', 'status', 'nextFollowUp', 'suggestedReply', 'initialScore'] as const) {
    if (a[k] !== undefined) (patch as Record<string, unknown>)[k] = a[k];
  }
  if (a.followUpStrategy !== undefined) patch.followUpStrategy = a.followUpStrategy as LeadPatchInput['followUpStrategy'];
  if (Object.keys(patch).length === 0) throw new Error('未提供任何要更新的字段');
  if (!leadGet(id)) throw new Error(`线索 ${id} 不存在`);
  leadUpdate(id, patch);
  return { updated: true, leadId: id };
}

/** 追加跟进记录（lead_followups + follow_up_history 同事务） */
export function coreLeadAddFollowup(a: Record<string, unknown>) {
  return leadAddFollowup({
    leadId: requireStr(a, 'leadId'),
    note: requireStr(a, 'note'),
    nextAt: optStr(a, 'nextAt'),
  });
}

/** 线索详情：线索本体 + 跟进记录 + 关联评论线索（commentRefs 为 camelCase，由适配层映射输出形状） */
export function coreLeadDetail(a: Record<string, unknown>) {
  const id = requireStr(a, 'id');
  const lead = leadGet(id);
  if (!lead) throw new Error(`线索 ${id} 不存在`);
  return {
    lead,
    followups: leadFollowups(id),
    commentRefs: commentLeadRefsByLead(id),
  };
}

/** 跟进策略单步改写（leadId / commentLeadId 二选一） */
export function coreLeadStrategyStepUpdate(a: Record<string, unknown>) {
  return strategyStepUpdateDb({
    leadId: optStr(a, 'leadId'),
    commentLeadId: optStr(a, 'commentLeadId'),
    stepIndex: Number(a.stepIndex),
    status: (a.status ?? '') as 'pending' | 'done' | 'skipped',
    result: optStr(a, 'result'),
    doneAt: optStr(a, 'doneAt'),
    operator: 'workbuddy',
  });
}
