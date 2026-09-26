import {
  AlertCircle,
  CheckCircle2,
  Circle,
  CircleDot,
  Send,
  Wand2,
} from 'lucide-react';
import type { ScheduleItem } from '../../../types';
import type { TicketRecord } from '@/store/tickets';
import { isTicketTerminal } from '../../../../electron/shared/ticket-flow';
import { bridge } from '@/lib/bridge';

/** 打开已投放作品链接（回填的 publishedUrl） */
export function onOpenUrl(url: string) {
  void bridge.shell.openExternal(url);
}

/** 工单状态展示配置 */
const TICKET_META: Record<
  string,
  { label: string; short: string; cls: string; icon: typeof Circle }
> = {
  Pending: { label: '工单待处理', short: '待办', cls: 'bg-amber-100 text-amber-700', icon: Circle },
  InProgress: { label: '工单进行中', short: '进行中', cls: 'bg-blue-100 text-blue-700', icon: CircleDot },
  Completed: { label: '工单已完成', short: '已完成', cls: 'bg-emerald-100 text-emerald-700', icon: CheckCircle2 },
  Terminated: { label: '工单已终止', short: '已终止', cls: 'bg-slate-100 text-slate-500', icon: Circle },
};

/** 工单状态徽标 */
export function TicketBadge({ ticket, compact }: { ticket?: TicketRecord; compact?: boolean }) {
  if (!ticket) return null;
  const meta = TICKET_META[ticket.status] ?? TICKET_META.Pending;
  const Icon = meta.icon;
  return (
    <span
      className={`px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5 ${meta.cls} ${
        compact ? 'text-[8px]' : ''
      }`}
    >
      <Icon size={compact ? 8 : 9} />
      {compact ? meta.short : meta.label}
    </span>
  );
}

/**
 * 工单操作按钮（业务动作驱动）：
 * 无工单 → 建单；待处理/未就绪 → AI 创作；内容就绪 → 去投放。
 * 工单完成不再手动推进 —— 由投放完成后自动闭环。
 */
export function TicketAction({
  item,
  ticket,
  onExecute,
  onPublish,
  onCreate,
  compact,
}: {
  item: ScheduleItem | null;
  ticket?: TicketRecord;
  /** 进入 AI 创作（待处理工单会同步推进为进行中） */
  onExecute: (item: ScheduleItem, ticket: TicketRecord) => void;
  /** 内容已就绪，进入投放 */
  onPublish: (item: ScheduleItem) => void;
  onCreate: (item: ScheduleItem) => void;
  compact?: boolean;
}) {
  if (!ticket) {
    return item ? (
      <button
        onClick={(e) => {
          e?.stopPropagation();
          onCreate(item);
        }}
        className={`inline-flex items-center gap-1 font-bold rounded-lg border border-slate-200 text-slate-500 hover:text-violet-600 hover:border-violet-200 hover:bg-violet-50 transition-all ${
          compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-3 py-1.5 text-xs'
        }`}
        title="为该排期生成待办工单"
      >
        <Send size={compact ? 8 : 11} />
        建工单
      </button>
    ) : null;
  }

  // 终态（已完成/已终止）不再提供操作 —— 完成由投放闭环驱动
  if (isTicketTerminal(ticket.status)) return null;
  if (!item) return null;

  const ready = Boolean(item.content?.trim());
  const btnBase = `inline-flex items-center gap-1 font-bold rounded-lg border transition-all ${
    compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-3 py-1.5 text-xs'
  }`;

  if (ready) {
    return (
      <button
        onClick={(e) => {
          e?.stopPropagation();
          onPublish(item);
        }}
        className={`${btnBase} border-blue-200 text-blue-600 hover:bg-blue-50 hover:border-blue-300`}
        title="内容已就绪，进入投放"
      >
        <Send size={compact ? 8 : 11} />
        去投放
      </button>
    );
  }

  return (
    <button
      onClick={(e) => {
        e?.stopPropagation();
        onExecute(item, ticket);
      }}
      className={`${btnBase} border-violet-200 text-violet-600 hover:bg-violet-50 hover:border-violet-300`}
      title={ticket.status === 'Pending' ? '开始 AI 创作，工单转为进行中' : '继续创作内容'}
    >
      <Wand2 size={compact ? 8 : 11} />
      {ticket.status === 'Pending' ? 'AI 创作' : '继续创作'}
    </button>
  );
}

/** 任务执行状态：已完成 / 待办 / 已过期 */
export type ExecState = 'done' | 'todo' | 'overdue';

export function execStateOf(item: ScheduleItem, today: string): ExecState {
  if (item.status === 'Published') return 'done';
  return item.date < today ? 'overdue' : 'todo';
}

const EXEC_META: Record<ExecState, { label: string; short: string; cls: string }> = {
  done: { label: '已完成', short: '完成', cls: 'bg-emerald-100 text-emerald-700' },
  todo: { label: '待办', short: '待办', cls: 'bg-blue-100 text-blue-700' },
  overdue: { label: '已过期', short: '过期', cls: 'bg-rose-100 text-rose-600' },
};

/** 日历卡片上的执行状态徽标 */
export function ExecBadge({ state, compact }: { state: ExecState; compact?: boolean }) {
  const meta = EXEC_META[state];
  const Icon = state === 'done' ? CheckCircle2 : state === 'overdue' ? AlertCircle : Circle;
  return (
    <span
      className={`px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5 ${meta.cls} ${
        compact ? 'text-[8px]' : ''
      }`}
    >
      <Icon size={compact ? 8 : 10} />
      {compact ? meta.short : meta.label}
    </span>
  );
}

export const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
