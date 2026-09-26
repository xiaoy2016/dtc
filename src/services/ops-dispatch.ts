import { bridge } from '@/lib/bridge';
import type { TicketInsertInput, TicketRecord } from '../../electron/shared/contract';
import type { ScheduleItem } from '@/types';
import { PLATFORM_LABEL } from '@/components/online-ops/shared-constants';

/**
 * 运营工单生成 —— 把 AI 运营规划生成的排期，转成自己的待办工单。
 *
 * 本机单用户自用：工单不是"派给别人"，而是"我要做的事"。
 * 运营计划 → 工单待办 → 按状态推进（待处理 / 进行中 / 已完成）→ 完成即同步排期为已发布。
 *
 * OP-22 按日派单口径：只有「当天到期」的排期才生成工单；
 * 未来排期等到期当天自动派发（dispatchTicketsForDate），过去排期不自动补建。
 */

/** 工单归属：本机使用者自己 */
export const OPS_OWNER = '我';

export interface OpsTicketContext {
  /** 本期运营主题（来自 AI 规划） */
  theme?: string;
  /** 选题推荐理由（按标题索引） */
  reasonOf?: (title: string) => string | undefined;
}

export interface OpsTicketCreateResult {
  created: TicketRecord[];
  /** 已存在未完成工单、被跳过的排期数 */
  skipped: number;
}

function kindLabel(item: ScheduleItem): string {
  return item.type === 'Article' || item.type === 'Campaign' ? '图文' : '短视频';
}

/** 单条排期 → 工单插入参数 */
export function buildOpsTicketInput(
  item: ScheduleItem,
  context: OpsTicketContext = {}
): TicketInsertInput {
  const now = new Date().toISOString();
  const platform = PLATFORM_LABEL[item.platform] ?? item.platform;
  const reason = context.reasonOf?.(item.title);

  return {
    type: 'OperationalExecution',
    status: 'Pending',
    customerName: `【${platform}】${item.title}`,
    assignedTo: OPS_OWNER,
    dueDate: item.date,
    executionTime: `${item.date} ${item.time || '待定'}`,
    executionStandard: `${platform}${kindLabel(item)} · 完成内容创作并按排期时间发布`,
    serviceContent: [
      context.theme ? `本期主题：${context.theme}` : '',
      reason ? `选题依据：${reason}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    opsScheduleId: item.id,
    opsStage: 'Publish',
    statusHistory: [
      {
        status: 'Pending',
        updatedAt: now,
        updatedBy: 'AI 运营规划',
        notes: '由 AI 运营规划生成，等待执行',
      },
    ],
  };
}

/**
 * 按排期批量生成运营工单。
 * 同一排期若已有未终止的工单则跳过，避免重复建单。
 */
export async function createOpsTickets(
  items: ScheduleItem[],
  context: OpsTicketContext = {}
): Promise<OpsTicketCreateResult> {
  if (!items.length) return { created: [], skipped: 0 };

  const existing = await bridge.ticket.list({ type: 'OperationalExecution' });
  const busy = new Set(
    existing
      .filter((t) => t.status !== 'Terminated' && t.opsScheduleId)
      .map((t) => t.opsScheduleId as string)
  );

  const targets = items.filter((i) => !busy.has(i.id));
  const created: TicketRecord[] = [];

  for (const item of targets) {
    const { id } = await bridge.ticket.insert(buildOpsTicketInput(item, context));
    const row = await bridge.ticket.get(id);
    if (row) created.push(row);
  }

  return { created, skipped: items.length - targets.length };
}

/**
 * OP-22 按日派单 —— 只为指定日期（通常今天）到期的排期生成工单：
 * 未来排期等到期当天再派，过去排期不自动补建（可在日历手动建单）。
 * 复用 createOpsTickets 的去重（已有未终止工单自动跳过），幂等可重入。
 */
export async function dispatchTicketsForDate(
  items: ScheduleItem[],
  date: string,
  context: OpsTicketContext = {}
): Promise<OpsTicketCreateResult> {
  return createOpsTickets(
    items.filter((i) => i.date === date),
    context
  );
}
