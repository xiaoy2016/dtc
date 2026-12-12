/**
 * IPC 接口定义 · 合同域：contract:* 的请求参数与返回类型（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { ContractListQuery, ContractInsertInput, ContractPatchInput, ContractRecord, ContractStatus } from '../../shared/contract/contract';

export type {
  ContractListQuery,
  ContractInsertInput,
  ContractPatchInput,
  ContractRecord,
};

/* ---------- 查询/单条 ---------- */
export type ContractListArgs = Partial<ContractListQuery>;
export type ContractListResult = ContractRecord[];
export interface ContractGetArgs { id: string }
export type ContractGetResult = ContractRecord | null;

/* ---------- 增删改/推进 ---------- */
export interface ContractInsertArgs { item: ContractInsertInput }
export type ContractInsertResult = string; // 新 id
export interface ContractUpdateArgs { id: string; patch: ContractPatchInput }
export interface ContractAdvanceArgs { id: string; toStatus?: ContractStatus; operator?: string }
export interface ContractRemoveArgs { id: string }

/* ---------- 统计 ---------- */
export type ContractCountResult = number;
