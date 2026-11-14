import { useMemo, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Circle,
  BellRing,
} from 'lucide-react';
import { PlatformIcon } from './Common';
import type { ScheduleItem, CalendarViewMode } from '../../types';
import type { TicketRecord } from '@/store/tickets';
import { selectTodayTickets } from '@/store/ops-tickets';
import {
  currentWeek,
  currentMonthGrid,
  calendarAnchorDate,
  weekStart,
} from '@/store/online-ops';
import CalendarGrid, { type CalendarDay } from './parts/CalendarGrid';
import { DAY_NAMES, TicketAction, TicketBadge } from './parts/CalendarBadges';

interface OpsCalendarProps {
  items: ScheduleItem[];
  today: string;
  /** 当前视图模式（受控，由父级持有以联动 AI 规划） */
  view: CalendarViewMode;
  /** 当前导航偏移（受控） */
  navOffset: number;
  onViewChange: (view: CalendarViewMode) => void;
  onNavOffsetChange: (offset: number) => void;
  onSchedule: (date: string, item?: ScheduleItem) => void;
  /** 进入执行流程（生成/编辑关联内容并发布） */
  onExecute: (item: ScheduleItem) => void;
  onDelete: (id: string) => void;
  onToggleStatus: (item: ScheduleItem) => void;
  /** 排期关联的运营执行工单 */
  opsTickets: TicketRecord[];
  /** 工单业务动作：进入 AI 创作（待处理工单同步推进为进行中） */
  onExecuteTicket: (item: ScheduleItem, ticket: TicketRecord) => void;
  /** 内容已就绪的排期直接进入投放 */
  onPublish: (item: ScheduleItem) => void;
  /** 为尚未建单的排期补建工单 */
  onCreateTicket: (item: ScheduleItem) => void;
  /** Agent 定位高亮的排期 ID（FR-D1） */
  focusScheduleId?: string;
  /** 反向引用（FR-D2）：排期上「问问 Agent」 */
  onAskAgent?: (item: ScheduleItem) => void;
}

export default function OpsCalendar({
  items,
  today,
  view,
  navOffset,
  onViewChange,
  onNavOffsetChange,
  onSchedule,
  onExecute,
  onDelete,
  onToggleStatus,
  opsTickets,
  onExecuteTicket,
  onPublish,
  onCreateTicket,
  focusScheduleId,
  onAskAgent,
}: OpsCalendarProps) {
  /* 排期 → 工单（发布执行阶段）索引 */
  const ticketMap = useMemo(() => {
    const m = new Map<string, TicketRecord>();
    for (const t of opsTickets) {
      if (t.opsScheduleId && t.opsStage === 'Publish') m.set(t.opsScheduleId, t);
    }
    return m;
  }, [opsTickets]);

  const scheduleById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  /* FR-D1：Agent 定位——切周视图并把导航偏移对齐到目标排期所在周 */
  useEffect(() => {
    if (!focusScheduleId) return;
    const it = items.find((i) => i.id === focusScheduleId);
    if (!it) return;
    const wTarget = weekStart(new Date(`${it.date}T00:00:00`));
    const wToday = weekStart(new Date(`${today}T00:00:00`));
    const diffDays = Math.round((Date.parse(wTarget) - Date.parse(wToday)) / 86400000);
    onViewChange('week');
    onNavOffsetChange(Math.round(diffDays / 7));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusScheduleId]);

  const todayTickets = useMemo(
    () => selectTodayTickets(opsTickets, today),
    [opsTickets, today]
  );

  /** 工单行渲染（今日列表） */
  const renderTicketRow = (t: TicketRecord) => {
    const item = t.opsScheduleId ? scheduleById.get(t.opsScheduleId) ?? null : null;
    return (
      <div key={t.id} className="px-5 py-3 flex items-center gap-3">
        <PlatformIcon platform={item?.platform ?? 'TikTok'} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-slate-800 truncate">{t.customerName}</p>
          <div className="flex items-center flex-wrap gap-2 mt-1">
            <TicketBadge ticket={t} compact />
            <span className="text-[11px] text-slate-400">
              {t.opsStage === 'DataCollect' ? '回收发布数据' : '完成内容创作与发布'}
            </span>
            <span className="text-[11px] text-slate-400">截止 {t.dueDate}</span>
          </div>
        </div>
        <TicketAction
          item={item}
          ticket={t}
          onExecute={onExecuteTicket}
          onPublish={onPublish}
          onCreate={onCreateTicket}
        />
      </div>
    );
  };

  /* 锚定日期：根据视图与导航偏移计算（月视图归一到 1 号避免溢出跳月） */
  const anchorStr = calendarAnchorDate(view, navOffset);
  const todayDate = useMemo(() => new Date(`${anchorStr}T00:00:00`), [anchorStr]);

  const week = currentWeek(todayDate).map((d) => ({ ...d, inCurrentMonth: true }));
  const monthGrid = currentMonthGrid(todayDate);
  const anchorDayName = DAY_NAMES[todayDate.getDay()];
  const activeDays: CalendarDay[] =
    view === 'day'
      ? [{ date: anchorStr, day: anchorDayName, inCurrentMonth: true }]
      : view === 'week'
        ? week
        : monthGrid;

  const periodLabel =
    view === 'day'
      ? `${todayDate.getMonth() + 1}月${todayDate.getDate()}日 ${anchorDayName}`
      : view === 'week'
        ? `${week[0].date.slice(5)} - ${week[6].date.slice(5)}`
        : `${todayDate.getFullYear()}年${todayDate.getMonth() + 1}月`;

  const dayItemsMap = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const d of activeDays) {
      map.set(
        d.date,
        items
          .filter((i) => i.date === d.date)
          .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
      );
    }
    return map;
  }, [activeDays, items]);

  return (
    <div className="space-y-6">
      {/* 日历 */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center text-rose-600">
              <CalendarIcon size={20} />
            </div>
            <div>
              <h3 className="font-bold text-slate-900">运营日历</h3>
              <p className="text-xs text-slate-500">{periodLabel} · 点击卡片编辑</p>
              <div className="flex items-center gap-3 mt-1 text-[10px] font-medium">
                <span className="flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 size={10} />
                  已完成
                </span>
                <span className="flex items-center gap-1 text-blue-600">
                  <Circle size={10} />
                  待办
                </span>
                <span className="flex items-center gap-1 text-rose-500">
                  <AlertCircle size={10} />
                  已过期
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1">
              <button
                onClick={() => onNavOffsetChange(navOffset - 1)}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={() => onNavOffsetChange(0)}
                className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-700 hover:bg-slate-50 rounded-lg border border-slate-200 transition-all"
              >
                今天
              </button>
              <button
                onClick={() => onNavOffsetChange(navOffset + 1)}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="flex p-1 bg-slate-100 rounded-lg">
              {([
                { key: 'day', label: '日' },
                { key: 'week', label: '周' },
                { key: 'month', label: '月' },
              ] as { key: CalendarViewMode; label: string }[]).map((v) => (
                <button
                  key={v.key}
                  onClick={() => { onViewChange(v.key); onNavOffsetChange(0); }}
                  className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                    view === v.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 日历主体网格（视图下沉至 parts/CalendarGrid） */}
        <CalendarGrid
          view={view}
          today={today}
          anchorStr={anchorStr}
          activeDays={activeDays}
          dayItemsMap={dayItemsMap}
          ticketMap={ticketMap}
          onSchedule={onSchedule}
          onExecute={onExecute}
          onDelete={onDelete}
          onToggleStatus={onToggleStatus}
          onExecuteTicket={onExecuteTicket}
          onPublish={onPublish}
          onCreateTicket={onCreateTicket}
          focusScheduleId={focusScheduleId}
          onAskAgent={onAskAgent}
        />
      </div>

      {/* 今日工单 —— 运营计划生成的待办，这里就是当天要完成的动作清单 */}
      {todayTickets.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <BellRing size={16} className="text-amber-500" />
              今日要完成的工单
              <span className="px-1.5 py-0.5 bg-amber-500 text-white text-[10px] font-bold rounded">
                {todayTickets.length}
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              收单 → AI 创作 → 投放，投放完成后工单自动闭环并反哺下期规划
            </p>
          </div>
          <div className="divide-y divide-slate-50">
            {todayTickets.map((t) => renderTicketRow(t))}
          </div>
        </div>
      )}
    </div>
  );
}
