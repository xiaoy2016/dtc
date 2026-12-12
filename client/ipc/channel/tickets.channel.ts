/**
 * IPC 通道常量 · 工单域：ticket:*。
 * 单一来源：preload.ts 与 handler/tickets.handler.ts 均引用本文件，禁止散落字符串。
 */
export const TICKET_LIST = 'ticket:list';
export const TICKET_GET = 'ticket:get';
export const TICKET_INSERT = 'ticket:insert';
export const TICKET_UPDATE = 'ticket:update';
export const TICKET_REMOVE = 'ticket:remove';
export const TICKET_ADVANCE = 'ticket:advance';
export const TICKET_CLEAR = 'ticket:clear';
export const TICKET_COUNT = 'ticket:count';
