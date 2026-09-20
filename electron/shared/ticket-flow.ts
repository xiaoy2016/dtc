/**
 * 工单状态机 —— 全端唯一权威定义。
 *
 * 架构约束「一处定义」：工单的合法流转只允许在本文件声明，
 * 主进程（sqlite.ticketAdvance 守卫）与渲染层（按钮、选择器）共同消费，
 * 禁止在组件 / store / 服务里再写一份流转规则。
 *
 * 该文件仅含纯常量与纯函数，不引入任何运行时依赖，主进程与渲染层均可 import。
 */

import type { TicketStatus, TicketType } from './contract';

/** 终态：进入后不可再流转 */
export const TICKET_TERMINAL_STATUS: readonly TicketStatus[] = ['Completed', 'Terminated'];

/**
 * 各工单类型的合法流转路径。
 * 数组中相邻两项（或跳步到 Terminated）即一次合法推进。
 */
export const TICKET_FLOW: Record<TicketType, readonly TicketStatus[]> = {
  LeadFollowUp: ['Pending', 'InProgress', 'ToBeAppointed', 'Appointed', 'Completed'],
  Appointment: ['Pending', 'InProgress', 'Appointed', 'Arrived', 'Completed'],
  Reception: ['Pending', 'InProgress', 'Completed'],
  Measurement: ['Pending', 'InProgress', 'Completed'],
  Design: ['Pending', 'InProgress', 'Completed'],
  RequirementConfirmation: ['Pending', 'InProgress', 'Completed'],
  // 运营执行工单是本机自用待办，完成后不派生下一张工单
  OperationalExecution: ['Pending', 'InProgress', 'Completed'],
};

/**
 * 工单完成时自动派生的后续工单类型。
 * 运营执行工单不在表中 —— 它由排期状态驱动，不派生新工单。
 */
export const TICKET_NEXT_TYPE: Partial<Record<TicketType, { type: TicketType; assignee: string }>> = {
  // 本机单用户自用：后续工单的负责人恒为「我」，不再出现角色名
  LeadFollowUp: { type: 'Appointment', assignee: '我' },
  Appointment: { type: 'Reception', assignee: '我' },
  Reception: { type: 'Design', assignee: '我' },
  Measurement: { type: 'Design', assignee: '我' },
  Design: { type: 'RequirementConfirmation', assignee: '我' },
};

/** 是否终态（已完成 / 已终止） */
export function isTicketTerminal(status: TicketStatus): boolean {
  return TICKET_TERMINAL_STATUS.includes(status);
}

/** 状态是否属于该工单类型的合法路径 */
export function isTicketStatusOnFlow(type: TicketType, status: TicketStatus): boolean {
  return TICKET_FLOW[type].includes(status);
}

/**
 * 状态推进合法性判定。
 * - 终止（Terminated）允许从任意非终态进入
 * - 其余只允许沿该类型的流转路径向后推进（可跳步，不允许回退）
 * - 终态不可再推进
 */
export function canAdvanceTicket(type: TicketType, from: TicketStatus, to: TicketStatus): boolean {
  if (to === from) return false;
  if (isTicketTerminal(from)) return false;
  if (to === 'Terminated') return true;

  const flow = TICKET_FLOW[type];
  const fromIdx = flow.indexOf(from);
  const toIdx = flow.indexOf(to);
  if (fromIdx < 0 || toIdx < 0) return false;
  return toIdx > fromIdx;
}

/** 给定当前状态，返回可选的下一步状态（渲染层按钮渲染用） */
export function nextTicketStatuses(type: TicketType, from: TicketStatus): TicketStatus[] {
  if (isTicketTerminal(from)) return [];
  const flow = TICKET_FLOW[type];
  const fromIdx = flow.indexOf(from);
  if (fromIdx < 0) return ['Terminated'];
  return [...flow.slice(fromIdx + 1), 'Terminated'];
}
