import { useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  Clock,
  Video,
  FileText,
  Plus,
  Trash2,
  Zap,
  AlertCircle,
  Play,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  Circle,
  CircleDot,
  Send,
  BellRing,
} from 'lucide-react';
import { PlatformIcon } from './Common';
import { motion } from 'motion/react';
import { getContentKind } from './content/types';
import type { ContentPlatform, ScheduleItem, CalendarViewMode } from '../../types';
import type { TicketRecord } from '@/store/tickets';
import { isTicketTerminal, nextTicketStatuses } from '../../../electron/shared/ticket-flow';
import { selectOverdueTickets, selectTodayTickets } from '@/store/ops-tickets';
import {
  currentWeek,
  currentMonthGrid,
  calendarAnchorDate,
} from '@/store/online-ops';
import { bridge } from '@/lib/bridge';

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
  ticketLogs: { id: string; title: string; platform: ContentPlatform; at: string }[];
  /** 排期关联的运营执行工单 */
  opsTickets: TicketRecord[];
  /** 推进工单状态（待处理 → 进行中 → 已完成） */
  onAdvanceTicket: (item: ScheduleItem | null, ticket: TicketRecord) => void;
  /** 为尚未建单的排期补建工单 */
  onCreateTicket: (item: ScheduleItem) => void;
}

/** 打开已投放作品链接（回填的 publishedUrl） */
function onOpenUrl(url: string) {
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
function TicketBadge({ ticket, compact }: { ticket?: TicketRecord; compact?: boolean }) {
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

/** 工单推进按钮：无工单 → 建单；待处理 → 开始；进行中 → 完成 */
function TicketAction({
  item,
  ticket,
  onAdvance,
  onCreate,
  compact,
}: {
  item: ScheduleItem | null;
  ticket?: TicketRecord;
  onAdvance: (item: ScheduleItem | null, ticket: TicketRecord) => void;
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

  // 终态判定与下一步状态统一取自状态机定义
  if (isTicketTerminal(ticket.status)) return null;

  const next = nextTicketStatuses(ticket.type, ticket.status).find((s) => s !== 'Terminated');
  const nextLabel = next === 'Completed' ? '完成工单' : '开始处理';
  return (
    <button
      onClick={(e) => {
        e?.stopPropagation();
        onAdvance(item, ticket);
      }}
      className={`inline-flex items-center gap-1 font-bold rounded-lg border transition-all ${
        ticket.status === 'Pending'
          ? 'border-blue-200 text-blue-600 hover:bg-blue-50 hover:border-blue-300'
          : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50 hover:border-emerald-300'
      } ${compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-3 py-1.5 text-xs'}`}
      title={`推进工单到${nextLabel}`}
    >
      <CheckCircle2 size={compact ? 8 : 11} />
      {nextLabel}
    </button>
  );
}

/** 任务执行状态：已完成 / 待办 / 已过期 */
type ExecState = 'done' | 'todo' | 'overdue';

function execStateOf(item: ScheduleItem, today: string): ExecState {
  if (item.status === 'Published') return 'done';
  return item.date < today ? 'overdue' : 'todo';
}

const EXEC_META: Record<ExecState, { label: string; short: string; cls: string }> = {
  done: { label: '已完成', short: '完成', cls: 'bg-emerald-100 text-emerald-700' },
  todo: { label: '待办', short: '待办', cls: 'bg-blue-100 text-blue-700' },
  overdue: { label: '已过期', short: '过期', cls: 'bg-rose-100 text-rose-600' },
};

/** 日历卡片上的执行状态徽标 */
function ExecBadge({ state, compact }: { state: ExecState; compact?: boolean }) {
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

const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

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
  ticketLogs,
  opsTickets,
  onAdvanceTicket,
  onCreateTicket,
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
  /** 今日到期待办工单 + 已逾期工单 */
  const dueTickets = useMemo(
    () => [
      ...selectOverdueTickets(opsTickets, today),
      ...selectTodayTickets(opsTickets, today),
    ],
    [opsTickets, today]
  );

  /* 锚定日期：根据视图与导航偏移计算（月视图归一到 1 号避免溢出跳月） */
  const anchorStr = calendarAnchorDate(view, navOffset);
  const todayDate = useMemo(() => new Date(`${anchorStr}T00:00:00`), [anchorStr]);

  const week = currentWeek(todayDate).map((d) => ({ ...d, inCurrentMonth: true }));
  const monthGrid = currentMonthGrid(todayDate);
  const anchorDayName = DAY_NAMES[todayDate.getDay()];
  const activeDays =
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

        {/* 日视图：当日任务大卡片列表 / 周月视图：网格 */}
        {view === 'day' ? (
          <div className="space-y-2">
            {(dayItemsMap.get(anchorStr) ?? []).map((item) => {
              const state = execStateOf(item, today);
              const hasContent = !!(item.content && item.content.trim());
              const ticket = ticketMap.get(item.id);
              return (
                <motion.div
                  key={item.id}
                  whileHover={{ x: 2 }}
                  className={`flex items-center gap-4 p-4 rounded-xl border transition-all ${
                    state === 'done'
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : state === 'overdue'
                        ? 'bg-rose-50/60 border-rose-200'
                        : hasContent
                          ? 'bg-violet-50/60 border-violet-200'
                          : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <PlatformIcon platform={item.platform} />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {state === 'done' && (
                        <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                      )}
                      <p
                        className={`text-sm font-bold truncate ${
                          state === 'done' ? 'text-slate-500' : 'text-slate-800'
                        }`}
                      >
                        {item.title}
                      </p>
                    </div>
                    <div className="flex items-center flex-wrap gap-2.5 mt-1 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <Clock size={11} />
                        {item.time || '待定'}
                      </span>
                      <span>{getContentKind(item) === 'video' ? '短视频' : '图文'}</span>
                      <ExecBadge state={state} />
                      {hasContent && item.status !== 'Published' && (
                        <span className="px-1.5 py-0.5 bg-violet-100 text-violet-600 font-bold rounded flex items-center gap-0.5">
                          <Sparkles size={9} />
                          内容已就绪
                        </span>
                      )}
                      <TicketBadge ticket={ticket} />
                      {item.status === 'Published' && (
                        <span className="text-slate-400">
                          曝光 {item.exposure ?? 0} · 点击 {item.clicks ?? 0} · 留资 {item.leadsCaptured ?? 0}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'Published' && item.publishedUrl && (
                      <button
                        onClick={() => onOpenUrl(item.publishedUrl as string)}
                        className="p-2 rounded-lg border border-emerald-100 text-emerald-500 hover:text-emerald-600 hover:border-emerald-200 transition-all"
                        title="查看已发布作品"
                      >
                        <ExternalLink size={14} />
                      </button>
                    )}
                    {item.status === 'Published' && (item.exposure ?? 0) === 0 && (
                      <button
                        onClick={() => onSchedule(item.date, item)}
                        className="p-2 rounded-lg border border-amber-200 text-amber-500 hover:text-amber-600 hover:bg-amber-50 transition-all"
                        title="录入发布效果数据"
                      >
                        <Edit3 size={14} />
                      </button>
                    )}
                    {item.status === 'Published' && (
                      <button
                        onClick={() => onToggleStatus(item)}
                        className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-emerald-600 hover:border-emerald-200 transition-all"
                        title="撤回为待发布"
                      >
                        <RotateCcw size={14} />
                      </button>
                    )}
                    {item.status === 'Planned' && (
                      <>
                        <button
                          onClick={() => onSchedule(item.date, item)}
                          className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
                          title="编辑排期"
                        >
                          <Edit3 size={14} />
                        </button>
                        <TicketAction
                          item={item}
                          ticket={ticket}
                          onAdvance={onAdvanceTicket}
                          onCreate={onCreateTicket}
                        />
                        <button
                          onClick={() => onExecute(item)}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition-all shadow-sm ${
                            hasContent
                              ? 'bg-violet-600 text-white hover:bg-violet-700 shadow-violet-500/20'
                              : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-500/20'
                          }`}
                        >
                          <Play size={13} />
                          {hasContent ? '完成发布' : '执行'}
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => onDelete(item.id)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 transition-all"
                      title="删除"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </motion.div>
              );
            })}

            <button
              onClick={() => onSchedule(anchorStr)}
              className="w-full py-3 flex items-center justify-center gap-2 border border-dashed border-slate-200 rounded-xl text-slate-400 hover:text-blue-500 hover:border-blue-300 hover:bg-blue-50/50 transition-all"
            >
              <Plus size={14} />
              <span className="text-xs font-bold">添加任务到这一天</span>
            </button>
          </div>
        ) : (
        <div className="grid gap-3 grid-cols-7">
          {activeDays.map((d, idx) => {
            const isToday = d.date === today;
            const isPast = d.date < today;
            const dayItem = dayItemsMap.get(d.date) ?? [];
            const isMonthView = view === 'month';
            const dimmed = isMonthView && !d.inCurrentMonth;

            return (
              <div
                key={`${d.date}-${idx}`}
                className={`flex flex-col rounded-xl border transition-all ${
                  isMonthView ? 'min-h-[100px]' : 'min-h-[160px]'
                } ${
                  dimmed
                    ? 'border-slate-50 bg-slate-50/30 opacity-50'
                    : isToday
                      ? 'border-blue-200 bg-blue-50/30'
                      : isPast
                        ? 'border-slate-100 opacity-80'
                        : 'border-slate-100'
                }`}
              >
                <div
                  className={`p-2 border-b text-center rounded-t-xl ${
                    isToday ? 'border-blue-100 bg-blue-50' : 'border-slate-50 bg-slate-50/50'
                  }`}
                >
                  <p
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      isToday ? 'text-blue-600' : 'text-slate-400'
                    }`}
                  >
                    {d.day}
                  </p>
                  <p
                    className={`text-sm font-bold ${isToday ? 'text-blue-700' : 'text-slate-900'}`}
                  >
                    {d.date.split('-')[2]}
                  </p>
                </div>

                <div className="p-1.5 flex-1 space-y-1.5">
                  {dayItem.map((item) => {
                    const state = execStateOf(item, today);
                    const ticket = ticketMap.get(item.id);
                    return (
                      <motion.div
                        key={item.id}
                        whileHover={{ scale: 1.02 }}
                        onClick={() =>
                          item.status === 'Planned'
                            ? onExecute(item)
                            : onSchedule(item.date, item)
                        }
                        className={`group relative p-1.5 rounded-lg border shadow-sm cursor-pointer ${
                          state === 'done'
                            ? 'bg-emerald-50/50 border-emerald-100'
                            : state === 'overdue'
                              ? 'bg-rose-50/50 border-rose-200'
                              : 'bg-white border-dashed border-blue-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-0.5">
                          <PlatformIcon platform={item.platform} />
                          <ExecBadge state={state} compact />
                        </div>
                        <p
                          className={`text-[10px] font-bold line-clamp-2 leading-relaxed ${
                            state === 'done'
                              ? 'text-emerald-900'
                              : state === 'overdue'
                                ? 'text-rose-900'
                                : 'text-slate-800'
                          }`}
                        >
                          {item.title}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 text-slate-400">
                            <Clock size={9} />
                            <span className="text-[8px]">{item.time || '待定'}</span>
                          </div>
                          <TicketBadge ticket={ticket} compact />
                          {item.content ? (
                            <span className="text-[8px] px-1 py-0.5 bg-violet-100 text-violet-700 rounded font-bold">
                              内容就绪
                            </span>
                          ) : getContentKind(item) === 'video' ? (
                            <Video size={9} className="text-slate-400" />
                          ) : (
                            <FileText size={9} className="text-slate-400" />
                          )}
                        </div>
                        {item.status === 'Published' && (item.exposure ?? 0) > 0 && (
                          <p className="mt-0.5 text-[8px] text-emerald-600 font-medium">
                            曝光 {item.exposure} · 留资 {item.leadsCaptured ?? 0}
                          </p>
                        )}
                        {item.status === 'Published' && (item.exposure ?? 0) === 0 && (
                          <span className="mt-0.5 inline-flex items-center gap-1 text-[8px] text-amber-600 font-bold bg-amber-50 px-1 py-0.5 rounded">
                            <Edit3 size={8} />
                            待录入数据
                          </span>
                        )}

                        {!isMonthView && (
                          <div className="absolute top-1 right-1 hidden group-hover:flex gap-1">
                            {item.status === 'Published' && item.publishedUrl && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenUrl(item.publishedUrl as string);
                                }}
                                className="p-1 bg-white border border-emerald-100 rounded-md text-emerald-500 hover:text-emerald-600 hover:border-emerald-200 transition-all shadow-sm"
                                title="查看已发布作品"
                              >
                                <ExternalLink size={10} />
                              </button>
                            )}
                            {item.status === 'Planned' && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onExecute(item); }}
                                className="p-1 bg-white border border-slate-100 rounded-md text-slate-400 hover:text-blue-600 hover:border-blue-200 transition-all shadow-sm"
                                title="执行任务（生成内容并发布）"
                              >
                                <Play size={10} />
                              </button>
                            )}
                            {item.status === 'Published' && (item.exposure ?? 0) === 0 && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onSchedule(item.date, item); }}
                                className="p-1 bg-white border border-amber-200 rounded-md text-amber-500 hover:text-amber-600 hover:bg-amber-50 transition-all shadow-sm"
                                title="录入发布效果数据"
                              >
                                <Edit3 size={10} />
                              </button>
                            )}
                            {item.status === 'Published' && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onToggleStatus(item); }}
                                className="p-1 bg-white border border-slate-100 rounded-md text-slate-400 hover:text-emerald-600 hover:border-emerald-200 transition-all shadow-sm"
                                title="撤回为待发布"
                              >
                                <RotateCcw size={10} />
                              </button>
                            )}
                            <button
                              onClick={(e) => { e.stopPropagation(); onDelete(item.id); }}
                              className="p-1 bg-white border border-slate-100 rounded-md text-slate-400 hover:text-rose-600 hover:border-rose-200 transition-all shadow-sm"
                              title="删除"
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        )}
                      </motion.div>
                    );
                  })}

                  <button
                    onClick={() => onSchedule(d.date)}
                    className="w-full py-2 flex items-center justify-center border border-dashed border-slate-200 rounded-lg text-slate-300 hover:text-blue-500 hover:border-blue-300 hover:bg-blue-50/50 transition-all group"
                  >
                    <Plus size={14} className="group-hover:scale-110 transition-transform" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>

      {/* 今日工单 —— 运营计划生成的待办，这里就是当天要完成的动作清单 */}
      {dueTickets.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <BellRing size={16} className="text-amber-500" />
              今日要完成的工单
              <span className="px-1.5 py-0.5 bg-amber-500 text-white text-[10px] font-bold rounded">
                {dueTickets.length}
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              完成后排期自动标记为已发布，效果数据录入后反哺下一轮 AI 规划
            </p>
          </div>
          <div className="divide-y divide-slate-50">
            {dueTickets.map((t) => {
              const item = t.opsScheduleId ? scheduleById.get(t.opsScheduleId) ?? null : null;
              const overdue = !!t.dueDate && t.dueDate < today;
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
                      <span className={`text-[11px] ${overdue ? 'text-rose-500 font-bold' : 'text-slate-400'}`}>
                        {overdue ? `已逾期（${t.dueDate}）` : `截止 ${t.dueDate}`}
                      </span>
                    </div>
                  </div>
                  <TicketAction
                    item={item}
                    ticket={t}
                    onAdvance={onAdvanceTicket}
                    onCreate={onCreateTicket}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 执行记录 */}
      {ticketLogs.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <Zap size={16} className="text-blue-600" />
              任务执行记录
            </h3>
          </div>
          <div className="divide-y divide-slate-50">
            {ticketLogs.slice(0, 5).map((log) => (
              <div key={log.id} className="px-6 py-3 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <PlatformIcon platform={log.platform} />
                  <span className="text-sm text-slate-700 font-medium">{log.title}</span>
                </div>
                <span className="text-xs text-slate-400 font-mono">
                  {new Date(log.at).toLocaleString('zh-CN', { hour12: false })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
