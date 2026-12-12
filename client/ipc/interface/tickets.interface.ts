/**
 * IPC 接口定义 · 工单域：ticket:* 的请求参数与返回类型（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { TicketListQuery, TicketInsertInput, TicketPatchInput, TicketRecord, TicketStatus, TicketAdvanceResult } from '../../shared/contract/ticket';

export type {
  TicketListQuery,
  TicketInsertInput,
  TicketPatchInput,
  TicketRecord,
  TicketAdvanceResult,
};

/* ---------- 查询/单条 ---------- */
export type TicketListArgs = Partial<TicketListQuery>;
export type TicketListResult = TicketRecord[];
export interface TicketGetArgs { id: string }
export type TicketGetResult = TicketRecord | null;

/* ---------- 增删改 ---------- */
export interface TicketInsertArgs { item: TicketInsertInput }
export type TicketInsertResult = string; // 新 id
export interface TicketUpdateArgs { id: string; patch: TicketPatchInput }
export interface TicketRemoveArgs { id: string }

/* ---------- 状态机推进 ---------- */
export interface TicketAdvanceArgs {
  id: string;
  newStatus: TicketStatus;
  operator?: string;
  notes?: string;
  extraPatch?: TicketPatchInput;
}

/* ---------- 统计 ---------- */
export type TicketCountResult = number;
