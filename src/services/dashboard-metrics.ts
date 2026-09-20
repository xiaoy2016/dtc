/**
 * 运营看板聚合服务（纯函数）。
 *
 * 口径（唯一来源，与 doc/prompts/run/modules/M01-运营看板.md 登记一致）：
 * - 线索总量        = leads.length
 * - 待处理工单      = tickets 中 status ∈ {Pending, InProgress}
 * - 本周发布        = 本周（周一~周日）opsItems 中 status=Published 数 / 本周排期总数
 * - 工单完成率(%)   = 已完成工单数 / 工单总数 × 100（无工单按 0）
 * - 成交金额        = contracts 中 status ∈ {Signed, Paid, Completed} 的 amount 之和
 * - LTC 漏斗        = 线索获取(leads 总数) → 跟进中(Following) → 已预约(Appointed)
 *                     → 已成交(Converted) → 工单完成(Completed)
 * - 趋势(近 7 天)   = 按 createdAt 日期前缀匹配；自主获取 = source 非 HQ_Recommended/Referral，
 *                    推荐裂变 = 反之；conversion = 当日 Completed 工单数
 * - 渠道分布        = 按 leadSourceLabel(source) 聚合
 * - 动态            = leads(新增线索) + tickets(工单状态) 合并按时间倒序取前 8
 *
 * 所有输入来自各 store 的真实 items，无任何演示数据（约束 M01-C1）。
 */

import type { LeadRecord } from '@/store/leads';
import type { TicketRecord } from '@/store/tickets';
import type { ContractRecord } from '@/store/contracts';
import type { ScheduleItem } from '@/types';
import { selectWeekItems, selectWeekMetrics } from '@/store/online-ops';
import { leadSourceLabel } from '@/lib/labels';
import { recentDays, WEEKDAY_LABELS } from '@/lib/utils';

export interface DashboardKpis {
  totalLeads: number;
  pendingTickets: number;
  weekPublished: number;
  weekPlanned: number;
  completedTickets: number;
  totalTickets: number;
  completionRatePct: number;
  dealAmount: number;
}

export function computeKpis(params: {
  leads: LeadRecord[];
  tickets: TicketRecord[];
  contracts: ContractRecord[];
  opsItems: ScheduleItem[];
}): DashboardKpis {
  const { leads, tickets, contracts, opsItems } = params;
  const totalLeads = leads.length;
  const pendingTickets = tickets.filter(
    (t) => t.status === 'Pending' || t.status === 'InProgress'
  ).length;
  const week = selectWeekItems(opsItems);
  const weekPublished = week.filter((i) => i.status === 'Published').length;
  const weekPlanned = week.length;
  const completedTickets = tickets.filter((t) => t.status === 'Completed').length;
  const totalTickets = tickets.length;
  const completionRatePct =
    totalTickets > 0 ? Math.round((completedTickets / totalTickets) * 100) : 0;
  const dealAmount = contracts
    .filter((c) => c.status === 'Signed' || c.status === 'Paid' || c.status === 'Completed')
    .reduce((n, c) => n + (c.amount ?? 0), 0);
  return {
    totalLeads,
    pendingTickets,
    weekPublished,
    weekPlanned,
    completedTickets,
    totalTickets,
    completionRatePct,
    dealAmount,
  };
}

export interface FunnelStage {
  stage: string;
  value: number;
}

export function computeFunnel(
  leads: LeadRecord[],
  tickets: TicketRecord[]
): FunnelStage[] {
  const total = leads.length;
  const following = leads.filter((l) => l.status === 'Following').length;
  const appointed = leads.filter((l) => l.status === 'Appointed').length;
  const converted = leads.filter((l) => l.status === 'Converted').length;
  const ticketsCompleted = tickets.filter((t) => t.status === 'Completed').length;
  return [
    { stage: '线索获取', value: total },
    { stage: '跟进中', value: following },
    { stage: '已预约', value: appointed },
    { stage: '已成交', value: converted },
    { stage: '工单完成', value: ticketsCompleted },
  ];
}

export interface TrendPoint {
  name: string;
  selfLeads: number;
  hqLeads: number;
  leads: number;
  conversion: number;
}

export function computeTrend(
  leads: LeadRecord[],
  tickets: TicketRecord[],
  days = 7
): TrendPoint[] {
  const dayDefs = recentDays(days).map((date) => ({
    date,
    label: WEEKDAY_LABELS[new Date(`${date}T00:00:00`).getDay()],
  }));
  return dayDefs.map(({ date, label }) => {
    const dayLeads = leads.filter((l) => l.createdAt?.startsWith(date));
    const selfLeads = dayLeads.filter(
      (l) => l.source !== 'HQ_Recommended' && l.source !== 'Referral'
    ).length;
    const hqLeads = dayLeads.filter(
      (l) => l.source === 'HQ_Recommended' || l.source === 'Referral'
    ).length;
    const dayTickets = tickets.filter(
      (t) => t.createdAt?.startsWith(date) && t.status === 'Completed'
    ).length;
    return {
      name: label,
      selfLeads,
      hqLeads,
      leads: dayLeads.length,
      conversion: dayTickets,
    };
  });
}

export interface ChannelItem {
  name: string;
  value: number;
}

export function computeChannels(leads: LeadRecord[]): ChannelItem[] {
  const counts: Record<string, number> = {};
  for (const l of leads) {
    const key = leadSourceLabel(l.source ?? '其他');
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

export interface ActivityItem {
  user: string;
  action: string;
  time: string;
  type: string;
  ts: number;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  return `${Math.floor(diff / 86_400_000)}天前`;
}

export function computeActivities(
  leads: LeadRecord[],
  tickets: TicketRecord[]
): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const l of leads.slice(0, 20)) {
    items.push({
      user: l.name,
      action: `新增线索 · ${leadSourceLabel(l.source)} · ${l.grade}级`,
      time: relativeTime(l.createdAt),
      type: 'lead',
      ts: new Date(l.createdAt).getTime(),
    });
  }
  for (const t of tickets.slice(0, 20)) {
    items.push({
      user: t.customerName,
      action: `工单 ${t.type} → ${t.status}`,
      time: relativeTime(t.updatedAt),
      type: 'ticket',
      ts: new Date(t.updatedAt).getTime(),
    });
  }
  return items.sort((a, b) => b.ts - a.ts).slice(0, 8);
}
