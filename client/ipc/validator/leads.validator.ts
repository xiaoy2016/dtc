/**
 * IPC 参数校验 · 线索域：lead:*。
 * 边界纪律：id 类必填非空；去重处理 action 二选一；upsert 载荷必须为对象
 * （深层字段约束由 lead-gate / db 层校验，此处只守边界）。
 */
import { AppError, ERR } from '../../shared/error/errors';
import { reqStr, reqObj, optObj, reqArr, optEnum, reqEnum, optStr, optNum } from './kit';
import type {
  LeadListArgs,
  LeadGetArgs,
  LeadDupeListArgs,
  LeadDupeResolveArgs,
  LeadMergeArgs,
  LeadUndoMergeArgs,
  LeadUpdateArgs,
  LeadReviewQualityArgs,
  LeadConvertToContractArgs,
} from '../interface/leads.interface';
import type { LeadInsertInput, LeadPatchInput, LeadQualityReviewInput, LeadStatus } from '../../shared/contract/lead';
import { LEAD_STATUS, LEAD_GRADE } from '../../shared/contract/lead';

export const validateLeadList = (args: unknown): LeadListArgs => {
  const q = optObj(args, 'query') ?? {};
  return {
    status: optEnum(q, 'status', LEAD_STATUS) as LeadStatus | undefined,
    source: optStr(q, 'source'),
    grade: optEnum(q, 'grade', LEAD_GRADE),
    keyword: optStr(q, 'keyword'),
    limit: optNum(q, 'limit'),
  };
};

export const validateLeadGet = (args: unknown): LeadGetArgs => ({ id: reqStr(args, 'id') });

export const validateLeadUpsert = (args: unknown): { item: LeadInsertInput } => ({
  item: reqObj(args, 'item') as LeadInsertInput,
});

export const validateLeadBatchInsert = (args: unknown): { items: LeadInsertInput[] } => ({
  items: reqArr(args, 'items') as LeadInsertInput[],
});

export const validateLeadDupeList = (args: unknown): LeadDupeListArgs => {
  const q = optObj(args, 'query') ?? {};
  return { status: optEnum(q, 'status', ['pending', 'merged', 'dismissed']) as LeadDupeListArgs['status'] };
};

export const validateLeadDupeResolve = (args: unknown): LeadDupeResolveArgs => ({
  id: reqStr(args, 'id'),
  action: reqEnum(args, 'action', ['merge', 'dismiss']) as 'merge' | 'dismiss',
});

export const validateLeadMerge = (args: unknown): LeadMergeArgs => ({
  masterId: reqStr(args, 'masterId'),
  slaveId: reqStr(args, 'slaveId'),
  opts: optObj(args, 'opts'),
});

export const validateLeadUndoMerge = (args: unknown): LeadUndoMergeArgs => ({
  mergeId: reqStr(args, 'mergeId'),
});

export const validateLeadUpdate = (args: unknown): LeadUpdateArgs => ({
  id: reqStr(args, 'id'),
  patch: reqObj(args, 'patch') as LeadPatchInput,
});

export const validateLeadReviewQuality = (args: unknown): LeadReviewQualityArgs => ({
  id: reqStr(args, 'id'),
  review: reqObj(args, 'review') as LeadQualityReviewInput,
});

export const validateLeadRemove = (args: unknown): { id: string } => ({ id: reqStr(args, 'id') });

export const validateLeadConvertToContract = (args: unknown): LeadConvertToContractArgs => {
  if (!args || typeof args !== 'object' || Array.isArray(args)) invalid('载荷必须为对象');
  const src = args as Record<string, unknown>;
  const { leadId, amount, ...rest } = src as { leadId?: unknown; amount?: unknown };
  if (typeof leadId !== 'string' || !leadId.trim()) invalid('leadId 必须为非空字符串');
  if (amount !== undefined && amount !== null && typeof amount !== 'number') invalid('amount 必须为数字');
  return { leadId, amount, ...rest } as LeadConvertToContractArgs;
};

function invalid(what: string): never {
  throw new AppError(ERR.IPC_INVALID_ARG, `IPC 参数非法：${what}`);
}
