import {
  Clock,
  Video,
  FileText,
  Plus,
  Trash2,
  Play,
  RotateCcw,
  Edit3,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  MessageCircle,
} from 'lucide-react';
import { useEffect } from 'react';
import { PlatformIcon } from '../Common';
import { motion } from 'motion/react';
import { getContentKind } from '../content/types';
import type { CalendarViewMode, ScheduleItem } from '../../../types';
import type { TicketRecord } from '@/store/tickets';
import {
  execStateOf,
  ExecBadge,
  onOpenUrl,
  TicketAction,
  TicketBadge,
} from './CalendarBadges';

export interface CalendarDay {
  date: string;
  day: string;
  inCurrentMonth: boolean;
}

interface Props {
  view: CalendarViewMode;
  today: string;
  /** 日视图锚定日期 */
  anchorStr: string;
  activeDays: CalendarDay[];
  dayItemsMap: Map<string, ScheduleItem[]>;
  /** 排期 → 发布执行工单索引 */
  ticketMap: Map<string, TicketRecord>;
  onSchedule: (date: string, item?: ScheduleItem) => void;
  onExecute: (item: ScheduleItem) => void;
  onDelete: (id: string) => void;
  onToggleStatus: (item: ScheduleItem) => void;
  /** 工单业务动作：进入 AI 创作（待处理工单同步推进为进行中） */
  onExecuteTicket: (item: ScheduleItem, ticket: TicketRecord) => void;
  /** 内容已就绪的排期直接进入投放 */
  onPublish: (item: ScheduleItem) => void;
  onCreateTicket: (item: ScheduleItem) => void;
  /** Agent 定位高亮的排期 ID（FR-D1） */
  focusScheduleId?: string;
  /** 反向引用（FR-D2）：排期上「问问 Agent」 */
  onAskAgent?: (item: ScheduleItem) => void;
}

/** 日历主体网格：日视图任务列表 + 周/月视图网格，自 OpsCalendar 机械搬移 */
export default function CalendarGrid({
  view,
  today,
  anchorStr,
  activeDays,
  dayItemsMap,
  ticketMap,
  onSchedule,
  onExecute,
  onDelete,
  onToggleStatus,
  onExecuteTicket,
  onPublish,
  onCreateTicket,
  focusScheduleId,
  onAskAgent,
}: Props) {
  /* FR-D1：定位高亮后滚动到可见位置 */
  useEffect(() => {
    if (!focusScheduleId) return;
    const el = document.getElementById(`sch-${focusScheduleId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focusScheduleId, view]);

  return (
    <>
      {/* 日视图：当日任务大卡片列表 / 周月视图：网格 */}
      {view === 'day' ? (
        <div className="space-y-2">
          {(dayItemsMap.get(anchorStr) ?? []).map((item) => {
            const state = execStateOf(item, today);
            const hasContent = !!(item.content && item.content.trim());
            const ticket = ticketMap.get(item.id);
            const isFocused = item.id === focusScheduleId;
            return (
              <motion.div
                key={item.id}
                id={`sch-${item.id}`}
                whileHover={{ x: 2 }}
                className={`flex items-center gap-4 p-4 rounded-xl border transition-all ${
                  isFocused
                    ? 'bg-blue-50 border-blue-400 ring-2 ring-blue-300'
                    : state === 'done'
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
                  {onAskAgent && (
                    <button
                      onClick={() => onAskAgent(item)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-blue-600 hover:border-blue-200 transition-all"
                      title="问问 Agent"
                    >
                      <MessageCircle size={14} />
                    </button>
                  )}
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
                        onExecute={onExecuteTicket}
                        onPublish={onPublish}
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
                        {hasContent ? '编辑内容' : '执行'}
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
                      id={`sch-${item.id}`}
                      whileHover={{ scale: 1.02 }}
                      onClick={() =>
                        item.status === 'Planned'
                          ? onExecute(item)
                          : onSchedule(item.date, item)
                      }
                      className={`group relative p-1.5 rounded-lg border shadow-sm cursor-pointer ${
                        item.id === focusScheduleId
                          ? 'bg-blue-50 border-blue-400 ring-2 ring-blue-300'
                          : state === 'done'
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
                        {item.content?.trim() ? (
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
                          {onAskAgent && (
                            <button
                              onClick={(e) => { e.stopPropagation(); onAskAgent(item); }}
                              className="p-1 bg-white border border-slate-100 rounded-md text-slate-400 hover:text-blue-600 hover:border-blue-200 transition-all shadow-sm"
                              title="问问 Agent"
                            >
                              <MessageCircle size={10} />
                            </button>
                          )}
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
    </>
  );
}
