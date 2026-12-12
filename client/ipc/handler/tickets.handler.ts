/**
 * IPC Handler · 工单域：ticket:*（工单 CRUD + 状态机推进）。
 * 数据层：services/sqlite（统一转出口）；全部数据型通道，统一 guard 收口（B-1）。
 */
import { ipcMain } from 'electron';
import {
  TICKET_LIST, TICKET_GET, TICKET_INSERT, TICKET_UPDATE, TICKET_REMOVE,
  TICKET_ADVANCE, TICKET_CLEAR, TICKET_COUNT,
} from '../channel/tickets.channel';
import {
  validateTicketList, validateTicketGet, validateTicketInsert, validateTicketUpdate,
  validateTicketRemove, validateTicketAdvance,
} from '../validator/tickets.validator';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import {
  ticketList, ticketGet, ticketInsert, ticketUpdate, ticketRemove, ticketAdvance, ticketClear, ticketCount,
} from '../../services/sqlite';

export function registerTicketsHandler(): void {
  /** 分页查询工单（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(TICKET_LIST, withChannelLog(TICKET_LIST, guard((_e, args) =>
    ticketList(validateTicketList(args)))));
  /** 按 id 取单条工单；不存在返回 null */
  ipcMain.handle(TICKET_GET, withChannelLog(TICKET_GET, guard((_e, args) =>
    ticketGet(validateTicketGet(args).id))));
  /** 新建工单，返回新 id */
  ipcMain.handle(TICKET_INSERT, withChannelLog(TICKET_INSERT, guard((_e, args) => ({
    id: ticketInsert(validateTicketInsert(args).item),
  }))));
  /** 局部更新工单字段（patch 为增量字段） */
  ipcMain.handle(TICKET_UPDATE, withChannelLog(TICKET_UPDATE, guard((_e, args) => {
    const { id, patch } = validateTicketUpdate(args);
    return ticketUpdate(id, patch);
  })));
  /** 删除单条工单 */
  ipcMain.handle(TICKET_REMOVE, withChannelLog(TICKET_REMOVE, guard((_e, args) =>
    ticketRemove(validateTicketRemove(args).id))));
  /**
   * 工单状态机推进：newStatus 为目标状态；operator/notes 留痕，
   * extraPatch 允许推进时附带字段更新（非法状态转移由数据层校验抛错）。
   */
  ipcMain.handle(TICKET_ADVANCE, withChannelLog(TICKET_ADVANCE, guard((_e, args) => {
    const { id, newStatus, operator, notes, extraPatch } = validateTicketAdvance(args);
    return ticketAdvance(id, newStatus, operator, notes, extraPatch);
  })));
  /** 清空全部工单（测试/重置场景） */
  ipcMain.handle(TICKET_CLEAR, withChannelLog(TICKET_CLEAR, guard(() => ticketClear())));
  /** 工单总数 */
  ipcMain.handle(TICKET_COUNT, withChannelLog(TICKET_COUNT, guard(() => ticketCount())));
}
