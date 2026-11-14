import { useMemo } from 'react';
import {
  Bot,
  Send,
  PanelLeftClose,
  ListChecks,
  BarChart3,
  AlarmClock,
  Sparkles,
} from 'lucide-react';
import {
  useOnlineOpsStore,
  todayStr,
  selectWeekMetrics,
  calcWeekOverWeekDelta,
  selectOverdue,
} from '@/store/online-ops';
import { useOpsTickets, selectTodayTickets } from '@/store/ops-tickets';
import type { OpsToolView } from '../index';

interface Props {
  activeView: OpsToolView;
  onNavigateView: (view: OpsToolView) => void;
  onCollapse: () => void;
}

/** 环比格式化：null 表示「从无到有」，展示 — 避免语义失真（同 store 口径） */
function fmtDelta(v: number | null): string {
  if (v === null) return '—';
  return `${v > 0 ? '+' : ''}${v}%`;
}

/**
 * Agent 对话区（v0.2 M3 · T1 骨架）：
 * 欢迎态 = 运营快照 + 快捷指令（跳转工具视图）。
 * 对话流与工具调用将在 T4/T5 接入（services/ops-agent.ts + store/ops-agent.ts），
 * 输入框当前为占位禁用态。
 */
export default function AgentConversation({ activeView, onNavigateView, onCollapse }: Props) {
  const items = useOnlineOpsStore((s) => s.items);
  const opsTickets = useOpsTickets();
  const today = todayStr();

  const snapshot = useMemo(() => {
    const week = selectWeekMetrics(items);
    const delta = calcWeekOverWeekDelta(items);
    return {
      week,
      delta,
      todayTickets: selectTodayTickets(opsTickets, today),
      overdue: selectOverdue(items),
    };
  }, [items, opsTickets, today]);

  const quickActions: { label: string; icon: typeof BarChart3; view: OpsToolView; active: boolean }[] = [
    { label: '今日待办', icon: ListChecks, view: 'tickets', active: activeView === 'tickets' },
    { label: '本周数据', icon: BarChart3, view: 'review', active: activeView === 'review' },
    { label: '逾期处理', icon: AlarmClock, view: 'calendar', active: activeView === 'calendar' },
  ];

  return (
    <aside className="w-full lg:w-[380px] shrink-0 lg:sticky lg:top-0 z-10">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col lg:max-h-[calc(100vh-11rem)] overflow-hidden">
        {/* 头部 */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100 bg-slate-50/60">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
            <Bot size={16} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-slate-900 leading-tight">运营助手</p>
            <p className="text-[10px] text-slate-400">线上运营 · Agent 面板</p>
          </div>
          <button
            onClick={onCollapse}
            title="收起助手"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        {/* 欢迎态：运营快照 + 快捷指令 */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div>
            <p className="text-sm font-bold text-slate-800">你好，看看今天的运营</p>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              排期、工单、数据表现一目了然；AI 对话能力上线后，可以直接让我查数据、调排期、生成计划。
            </p>
          </div>

          {/* 快照指标 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2">
              <p className="text-[10px] text-slate-400">今日待办工单</p>
              <p className="text-lg font-bold text-amber-600 leading-tight">{snapshot.todayTickets.length}</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2">
              <p className="text-[10px] text-slate-400">逾期排期</p>
              <p className={`text-lg font-bold leading-tight ${snapshot.overdue.length ? 'text-rose-600' : 'text-slate-700'}`}>
                {snapshot.overdue.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2">
              <p className="text-[10px] text-slate-400">本周已发布</p>
              <p className="text-lg font-bold text-emerald-600 leading-tight">{snapshot.week.published}</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2">
              <p className="text-[10px] text-slate-400">本周待发布</p>
              <p className="text-lg font-bold text-blue-600 leading-tight">{snapshot.week.planned - snapshot.week.published}</p>
            </div>
          </div>

          {/* 周环比 */}
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
            <p className="text-[10px] text-slate-400 mb-1.5">本周 vs 上周</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="text-xs text-slate-500">曝光</p>
                <p className="text-sm font-bold text-slate-800">{snapshot.week.exposure}</p>
                <p className="text-[10px] text-slate-400">{fmtDelta(snapshot.delta.delta.exposure)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">点击</p>
                <p className="text-sm font-bold text-slate-800">{snapshot.week.clicks}</p>
                <p className="text-[10px] text-slate-400">{fmtDelta(snapshot.delta.delta.clicks)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">留资</p>
                <p className="text-sm font-bold text-slate-800">{snapshot.week.leads}</p>
                <p className="text-[10px] text-slate-400">{fmtDelta(snapshot.delta.delta.leads)}</p>
              </div>
            </div>
          </div>

          {/* 快捷指令：跳转工具视图 */}
          <div>
            <p className="text-[10px] text-slate-400 mb-1.5">快捷入口</p>
            <div className="flex flex-wrap gap-2">
              {quickActions.map((action) => (
                <button
                  key={action.label}
                  onClick={() => onNavigateView(action.view)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                    action.active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                  }`}
                >
                  <action.icon size={12} />
                  {action.label}
                </button>
              ))}
            </div>
          </div>

          {/* 对话能力预告（T4/T5 接入后移除） */}
          <div className="flex items-start gap-2 rounded-xl border border-dashed border-blue-200 bg-blue-50/50 px-3 py-2.5">
            <Sparkles size={14} className="text-blue-500 mt-0.5 shrink-0" />
            <p className="text-[11px] text-blue-700 leading-relaxed">
              AI 对话开发中（M3 · T4/T5）：上线后这里就是对话主界面，可让 Agent 查数据、调排期、生成运营计划。
            </p>
          </div>
        </div>

        {/* 输入区占位（T4 接入对话后启用） */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <input
              disabled
              placeholder="对话能力即将上线…"
              className="flex-1 bg-transparent text-sm outline-none text-slate-400 placeholder:text-slate-400 disabled:cursor-not-allowed"
            />
            <Send size={16} className="text-slate-300" />
          </div>
        </div>
      </div>
    </aside>
  );
}
