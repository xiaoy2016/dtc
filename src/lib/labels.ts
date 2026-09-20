/**
 * 枚举 → 中文标签：全端唯一定义。
 *
 * 背景：此前 Dashboard 与 lead-management 各存一份 `SOURCE_LABELS` 且取值漂移
 * （系统截取 / 系统捉取、线下 / 门店、裂变 / 转介绍），同一个来源在两个页面显示不同。
 * 统一到这里后两处 UI 显示一致，新增来源只改这一处。
 *
 * 状态/类型徽标映射也收敛到这里（一处定义），各业务域只声明「状态 → { label, className }」，
 * 不再各自拼装 span，保证徽标在全局一致，消除 StatusBadge 多份实现。
 */

import type { StatusMeta } from '@/components/ui/StatusBadge';

/** 线索来源 */
export const LEAD_SOURCE_LABELS: Record<string, string> = {
  ShortVideo: '短视频',
  RedNote: '小红书',
  WeChatChannels: '视频号',
  OfficialAccount: '公众号',
  HQ_Recommended: '总部推荐',
  Store: '线下门店',
  Referral: '转介绍',
  PrivateMessage: '私信',
  SystemCaptured: '系统截取',
  ManualEntry: '手动录入',
  AiMined: 'AI 挖掘',
};

/** 取标签，未知枚举原样返回（避免线上出现空白） */
export function leadSourceLabel(source: string): string {
  return LEAD_SOURCE_LABELS[source] ?? source;
}

/* ------------------------------------------------------------------ */
/* 工单类型 / 状态：全端唯一定义                                        */
/* ------------------------------------------------------------------ */

export const TICKET_TYPE_LABELS: Record<string, string> = {
  LeadFollowUp: '线索跟进',
  Appointment: '预约服务',
  Reception: '到店接待',
  Measurement: '上门量尺',
  Design: '方案设计',
  RequirementConfirmation: '需求确认',
  OperationalExecution: '运营执行',
};

export const ticketTypeLabel = (t: string): string => TICKET_TYPE_LABELS[t] ?? t;

export const TICKET_STATUS_LABELS: Record<string, string> = {
  Pending: '待处理',
  InProgress: '执行中',
  ToBeAppointed: '已预约',
  Appointed: '已预约',
  Arrived: '已到店',
  Completed: '已完成',
  Terminated: '已终止',
};

export const ticketStatusLabel = (s: string): string => TICKET_STATUS_LABELS[s] ?? s;

/* ------------------------------------------------------------------ */
/* 状态 → 徽标样式：各业务域复用的唯一定义                              */
/* ------------------------------------------------------------------ */

/** 线索状态 → 徽标 */
export const LEAD_STATUS_META: Record<string, StatusMeta> = {
  Following: { label: '跟进中', className: 'bg-amber-50 text-amber-600 border-amber-100' },
  Valid: { label: '有效线索', className: 'bg-indigo-50 text-indigo-600 border-indigo-100' },
  Invalid: { label: '无效线索', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  Appointed: { label: '已预约', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Converted: { label: '已成交', className: 'bg-violet-50 text-violet-600 border-violet-100' },
};

/** 合同状态 → 徽标 */
export const CONTRACT_STATUS_META: Record<string, StatusMeta> = {
  Quoted: { label: '已报价', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  Signed: { label: '已签署', className: 'bg-blue-50 text-blue-600 border-blue-100' },
  Paid: { label: '已付款', className: 'bg-amber-50 text-amber-600 border-amber-100' },
  Completed: { label: '已完成', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
};

/** 合同状态 → 标签（下拉/标题用） */
export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  Quoted: '已报价',
  Signed: '已签署',
  Paid: '已付款',
  Completed: '已完成',
};

/** 排期状态 → 徽标 */
export const SCHEDULE_STATUS_META: Record<string, StatusMeta> = {
  Published: { label: '已发布', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Planned: { label: '计划中', className: 'bg-blue-50 text-blue-600 border-blue-100' },
  Draft: { label: '草稿', className: 'bg-slate-50 text-slate-500 border-slate-100' },
};
