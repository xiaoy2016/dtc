/**
 * IPC 参数校验 · 工单域：ticket:*。
 * 边界纪律：id 必填非空；newStatus 为工单状态枚举（合法转移由数据层状态机校验）。
 */
import { reqStr, reqObj, optObj, optStr, reqEnum } from './kit';
import type {
  TicketListArgs,
  TicketGetArgs,
  TicketInsertArgs,
  TicketUpdateArgs,
  TicketRemoveArgs,
  TicketAdvanceArgs,
} from '../interface/tickets.interface';
import type { TicketStatus } from '../../shared/contract/ticket';
import { TICKET_STATUS } from '../../shared/contract/ticket';

export const validateTicketList = (args: unknown): TicketListArgs => optObj(args, 'query') ?? {};
export const validateTicketGet = (args: unknown): TicketGetArgs => ({ id: reqStr(args, 'id') });
export const validateTicketInsert = (args: unknown): TicketInsertArgs => ({
  item: reqObj(args, 'item') as TicketInsertArgs['item'],
});
export const validateTicketUpdate = (args: unknown): TicketUpdateArgs => ({
  id: reqStr(args, 'id'),
  patch: reqObj(args, 'patch') as TicketUpdateArgs['patch'],
});
export const validateTicketRemove = (args: unknown): TicketRemoveArgs => ({ id: reqStr(args, 'id') });
export const validateTicketAdvance = (args: unknown): TicketAdvanceArgs => ({
  id: reqStr(args, 'id'),
  newStatus: reqEnum(args, 'newStatus', TICKET_STATUS) as TicketStatus,
  operator: optStr(args, 'operator'),
  notes: optStr(args, 'notes'),
  extraPatch: optObj(args, 'extraPatch') as TicketAdvanceArgs['extraPatch'],
});
