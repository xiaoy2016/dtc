/**
 * IPC 接口定义 · 线索域：lead:* 的请求参数与返回类型（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { LeadListQuery, LeadInsertInput, LeadPatchInput, LeadQualityReviewInput, LeadRecord, LeadDupe, LeadUpsertResult, LeadStatus, LeadQuality } from '../../shared/contract/lead';
import type { ContractStatus } from '../../shared/contract/contract';

export type {
  LeadListQuery,
  LeadInsertInput,
  LeadPatchInput,
  LeadQualityReviewInput,
  LeadRecord,
  LeadDupe,
  LeadUpsertResult,
};

/* ---------- 查询/单条 ---------- */
export type LeadListArgs = Partial<LeadListQuery>;
export type LeadListResult = LeadRecord[];
export interface LeadGetArgs { id: string }
export type LeadGetResult = LeadRecord | null;

/* ---------- 去重/合并 ---------- */
export interface LeadDupeListArgs { status?: 'pending' | 'merged' | 'dismissed' }
export type LeadDupeListResult = LeadDupe[];
export interface LeadDupeResolveArgs { id: string; action: 'merge' | 'dismiss' }
export interface LeadMergeArgs {
  masterId: string;
  slaveId: string;
  opts?: Record<string, unknown>;
}
export interface LeadUndoMergeArgs { mergeId: string }
export type LeadUndoMergeResult = Record<string, unknown>; // MergeLogEntry

/* ---------- 更新/质检 ---------- */
export interface LeadUpdateArgs { id: string; patch: LeadPatchInput }
export interface LeadReviewQualityArgs { id: string; review: LeadQualityReviewInput }
export type LeadReviewQualityResult = LeadRecord;

/* ---------- 转化 ---------- */
export interface LeadConvertToContractArgs {
  leadId: string;
  /** 转化金额（可选） */
  amount?: number;
  /** 目标合同状态（可选，默认按状态机） */
  toStatus?: ContractStatus;
  /** 商品明细（可选） */
  items?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/* ---------- 统计 ---------- */
export type LeadStatusStat = { status: LeadStatus; count: number; quality?: LeadQuality };
export type LeadCountResult = number;
