import { useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  Clock,
  Video,
  FileText,
  Plus,
  Trash2,
  Zap,
  Play,
  RotateCcw,
  Target,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ListTodo,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { PlatformIcon } from './Common';
import { motion } from 'motion/react';
import { getContentKind } from './content/types';
import type { ContentPlatform, ContentPlan, ScheduleItem, CalendarViewMode } from '../../types';
import {
  selectPlanProgress,
  currentWeek,
  currentMonthGrid,
  calendarAnchorDate,
} from '@/store/online-ops';
import { bridge } from '@/lib/bridge';
import { PLATFORM_LABEL } from './shared-constants';

interface OpsCalendarProps {
  items: ScheduleItem[];
  plans: ContentPlan[];
  today: string;
  /** 当前视图模式（受控，由父级持有以联动 AI 规划） */
  view: CalendarViewMode;
  /** 当前导航偏移（受控） */
  navOffset: number;
  onViewChange: (view: CalendarViewMode) => void;
  onNavOffsetChange: (offset: number) => void;
  onUpdatePlan: (platform: ContentPlatform, patch: Partial<ContentPlan>) => void;
  onSchedule: (date: string, item?: ScheduleItem) => void;
  /** 进入执行流程（生成/编辑关联内容并发布） */
  onExecute: (item: ScheduleItem) => void;
  onDelete: (id: string) => void;
  onToggleStatus: (item: ScheduleItem) => void;
  ticketLogs: { id: string; title: string; platform: ContentPlatform; at: string }[];
}

/** 打开已投放作品链接（回填的 publishedUrl） */
function onOpenUrl(url: string) {
  void bridge.shell.openExternal(url);
}

const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export default function OpsCalendar({
  items,
  plans,
  today,
  view,
  navOffset,
  onViewChange,
  onNavOffsetChange,
  onUpdatePlan,
  onSchedule,
  onExecute,
  onDelete,
  onToggleStatus,
  ticketLogs,
}: OpsCalendarProps) {
  const progress = selectPlanProgress(items, plans);
  const totalTarget = plans.reduce((n, p) => n + p.weeklyTarget, 0);
  const totalPublished = progress.reduce((n, p) => n + p.publishedCount, 0);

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

  /* 待执行任务列表（所有 Planned 状态，按日期+时间排序） */
  const pendingTasks = useMemo(
    () =>
      items
        .filter((i) => i.status === 'Planned')
        .sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`)),
    [items]
  );

  return (
    <div className="space-y-6">
      {/* 平台进度条（紧凑） */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
            <Target size={16} className="text-rose-500" />
            本周目标进度
          </h3>
          <span className="text-xs text-slate-400 font-medium">
            已发布 {totalPublished}/{totalTarget} 条
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {progress.map((plan) => {
            const pct = Math.min(100, (plan.publishedCount / plan.weeklyTarget) * 100);
            return (
              <div key={plan.platform} className="space-y-2">
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-2">
                    <PlatformIcon platform={plan.platform} />
                    <span className="text-xs font-bold text-slate-900">
                      {PLATFORM_LABEL[plan.platform]}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        onUpdatePlan(plan.platform, {
                          weeklyTarget: Math.max(1, plan.weeklyTarget - 1),
                        })
                      }
                      className="w-4 h-4 flex items-center justify-center rounded border border-slate-200 text-slate-400 hover:text-slate-700 hover:border-slate-300"
                    >
                      <span className="text-[10px]">-</span>
                    </button>
                    <span
                      className={`text-xs font-bold ${
                        plan.publishedCount >= plan.weeklyTarget ? 'text-emerald-600' : 'text-slate-500'
                      }`}
                    >
                      {plan.publishedCount}/{plan.weeklyTarget}
                    </span>
                    <button
                      onClick={() =>
                        onUpdatePlan(plan.platform, { weeklyTarget: plan.weeklyTarget + 1 })
                      }
                      className="w-4 h-4 flex items-center justify-center rounded border border-slate-200 text-slate-400 hover:text-slate-700 hover:border-slate-300"
                    >
                      <span className="text-[10px]">+</span>
                    </button>
                  </div>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.5 }}
                    className={`h-full ${plan.publishedCount >= plan.weeklyTarget ? 'bg-emerald-500' : 'bg-blue-500'}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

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
              const overdue = item.status === 'Planned' && item.date < today;
              const hasContent = !!(item.content && item.content.trim());
              return (
                <motion.div
                  key={item.id}
                  whileHover={{ x: 2 }}
                  className={`flex items-center gap-4 p-4 rounded-xl border transition-all ${
                    item.status === 'Published'
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : overdue
                        ? 'bg-rose-50/60 border-rose-200'
                        : hasContent
                          ? 'bg-violet-50/60 border-violet-200'
                          : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <PlatformIcon platform={item.platform} />

                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-slate-800 truncate">{item.title}</p>
                    <div className="flex items-center flex-wrap gap-2.5 mt-1 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <Clock size={11} />
                        {item.time || '待定'}
                      </span>
                      <span>{getContentKind(item) === 'video' ? '短视频' : '图文'}</span>
                      {item.status === 'Published' ? (
                        <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-700 font-bold rounded">
                          已发布
                        </span>
                      ) : overdue ? (
                        <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 font-bold rounded">
                          已逾期
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 font-bold rounded">
                          待发布
                        </span>
                      )}
                      {hasContent && item.status !== 'Published' && (
                        <span className="px-1.5 py-0.5 bg-violet-100 text-violet-600 font-bold rounded flex items-center gap-0.5">
                          <Sparkles size={9} />
                          内容已就绪
                        </span>
                      )}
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
                    const overdue = item.status === 'Planned' && isPast && !dimmed;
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
                          item.status === 'Published'
                            ? 'bg-emerald-50/50 border-emerald-100'
                            : overdue
                              ? 'bg-rose-50/50 border-rose-200'
                              : 'bg-white border-dashed border-blue-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-0.5">
                          <PlatformIcon platform={item.platform} />
                          {item.status === 'Published' ? (
                            <span className="text-[8px] px-1 py-0.5 bg-emerald-100 text-emerald-700 rounded font-bold">
                              已发
                            </span>
                          ) : overdue ? (
                            <span className="text-[8px] px-1 py-0.5 bg-rose-100 text-rose-700 rounded font-bold">
                              逾期
                            </span>
                          ) : (
                            <span className="text-[8px] px-1 py-0.5 bg-blue-100 text-blue-700 rounded font-bold">
                              待发
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[10px] font-bold line-clamp-2 leading-relaxed ${
                            item.status === 'Published'
                              ? 'text-emerald-900'
                              : overdue
                                ? 'text-rose-900'
                                : 'text-slate-800'
                          }`}
                        >
                          {item.title}
                        </p>
                        <div className="mt-1 flex items-center justify-between">
                          <div className="flex items-center gap-1 text-slate-400">
                            <Clock size={9} />
                            <span className="text-[8px]">{item.time || '待定'}</span>
                          </div>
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

      {/* 待执行任务面板 —— 让用户一眼看到要做什么 */}
      {pendingTasks.length > 0 && (
        <div className="bg-gradient-to-r from-blue-50 to-violet-50 p-5 rounded-2xl border border-blue-100 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <ListTodo size={16} className="text-blue-600" />
              待执行任务队列
              <span className="px-1.5 py-0.5 bg-blue-600 text-white text-[10px] font-bold rounded">
                {pendingTasks.length}
              </span>
            </h3>
            <p className="text-xs text-slate-500">点击"执行"按钮 → AI 生成内容并完成发布</p>
          </div>

          <div className="grid gap-2">
            {pendingTasks.map((task) => {
              const overdue = task.date < today;
              const hasContent = !!(task.content && task.content.trim());
              return (
                <motion.div
                  key={task.id}
                  whileHover={{ x: 2 }}
                  className={`flex items-center gap-3 p-3 rounded-xl border transition-all ${
                    overdue
                      ? 'bg-rose-50/60 border-rose-200'
                      : hasContent
                        ? 'bg-violet-50/60 border-violet-200'
                        : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <PlatformIcon platform={task.platform} />

                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-slate-800 truncate">{task.title}</p>
                    <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <Clock size={11} />
                        {task.date.slice(5)} {task.time || '待定'}
                      </span>
                      <span>{getContentKind(task) === 'video' ? '短视频' : '图文'}</span>
                      {overdue && (
                        <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 font-bold rounded">
                          已逾期
                        </span>
                      )}
                      {hasContent && (
                        <span className="px-1.5 py-0.5 bg-violet-100 text-violet-600 font-bold rounded flex items-center gap-0.5">
                          <Sparkles size={9} />
                          内容已就绪
                        </span>
                      )}
                      {!hasContent && (
                        <span className="px-1.5 py-0.5 bg-amber-100 text-amber-600 font-bold rounded">
                          待开发内容
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onSchedule(task.date, task)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
                      title="编辑排期"
                    >
                      <Edit3 size={14} />
                    </button>
                    <button
                      onClick={() => onExecute(task)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition-all shadow-sm ${
                        hasContent
                          ? 'bg-violet-600 text-white hover:bg-violet-700 shadow-violet-500/20'
                          : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-500/20'
                      }`}
                    >
                      <Play size={13} />
                      {hasContent ? '完成发布' : '执行 / 开发内容'}
                    </button>
                  </div>
                </motion.div>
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
