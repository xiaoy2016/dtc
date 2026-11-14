import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Send,
  PanelLeftClose,
  ListChecks,
  BarChart3,
  AlarmClock,
  Sparkles,
  Square,
  RotateCcw,
  CalendarDays,
  Settings,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ExternalLink,
  MessageCircle,
} from 'lucide-react';
import {
  useOnlineOpsStore,
  todayStr,
  selectWeekMetrics,
  calcWeekOverWeekDelta,
  selectOverdue,
} from '@/store/online-ops';
import { useOpsTickets, selectTodayTickets } from '@/store/ops-tickets';
import { useSettingsStore } from '@/store/settings';
import {
  useOpsAgentStore,
  ACTIVE_PHASES,
  type AgentCard as Card,
  type AgentMessage,
  type AgentConfirmation,
} from '@/store/ops-agent';
import {
  runAgentTurn,
  confirmAgentWrite,
  cancelAgentWrite,
  stopAgentTurn,
  retryLastAgentTurn,
} from '@/services/ops-agent';
import { PLATFORM_LABEL } from '../shared-constants';
import type { OpsToolView } from '../index';

interface Props {
  activeView: OpsToolView;
  onNavigateView: (view: OpsToolView, focusScheduleId?: string) => void;
  onCollapse: () => void;
  onNavigateSettings?: () => void;
}

const PHASE_LABEL: Record<string, string> = {
  understanding: '正在理解需求…',
  planning: '正在规划步骤…',
  querying: '正在查询数据…',
  awaiting_confirm: '等待确认…',
  executing: '正在执行…',
  'cancel-requested': '正在停止…',
};

/** 环比格式化：null 表示「从无到有」，展示 — 避免语义失真（同 store 口径） */
function fmtDelta(v: number | null): string {
  if (v === null) return '—';
  return `${v > 0 ? '+' : ''}${v}%`;
}

function platformLabel(p: string): string {
  return (PLATFORM_LABEL as Record<string, string>)[p] ?? p;
}

/* ------------------------------ 卡片子组件 ------------------------------ */

function DataCard({ card }: { card: Extract<Card, { kind: 'data' }> }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5 mt-1.5">
      <p className="text-[10px] font-bold text-slate-400 mb-1.5">{card.title}</p>
      <div className="grid grid-cols-3 gap-x-3 gap-y-1.5">
        {card.rows.map((r) => (
          <div key={r.label}>
            <p className="text-[10px] text-slate-400">{r.label}</p>
            <p className="text-sm font-bold text-slate-800 leading-tight">
              {r.value}
              {r.delta && <span className="text-[10px] font-medium text-slate-400 ml-1">{r.delta}</span>}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function SchedulesCard({
  card,
  onOpen,
}: {
  card: Extract<Card, { kind: 'schedules' }>;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 mt-1.5 overflow-hidden">
      <p className="text-[10px] font-bold text-slate-400 px-3 pt-2 pb-1">{card.title}</p>
      {card.items.map((i) => (
        <button
          key={i.id}
          onClick={() => onOpen(i.id)}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-blue-50/60 transition-colors text-left"
          title="在日历中查看"
        >
          <span className="text-[10px] font-bold text-slate-400 shrink-0 w-14">{i.date.slice(5)}</span>
          <span className="text-[10px] px-1 py-0.5 rounded bg-slate-100 text-slate-500 font-bold shrink-0">
            {platformLabel(i.platform)}
          </span>
          <span className="text-xs text-slate-700 font-medium truncate flex-1">{i.title}</span>
          <span
            className={`text-[9px] font-bold shrink-0 px-1 rounded ${
              i.status === 'Published' ? 'text-emerald-600 bg-emerald-50' : 'text-blue-600 bg-blue-50'
            }`}
          >
            {i.status === 'Published' ? '已发布' : '待发布'}
          </span>
        </button>
      ))}
    </div>
  );
}

function PlanCard({ card }: { card: Extract<Card, { kind: 'plan' }> }) {
  const [open, setOpen] = useState(false);
  const shown = open ? card.topics : card.topics.slice(0, 6);
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/40 px-3 py-2.5 mt-1.5">
      <p className="text-xs font-bold text-violet-800">计划：{card.theme}</p>
      {card.description && <p className="text-[10px] text-violet-600 mt-0.5">{card.description}</p>}
      <div className="mt-1.5 space-y-1">
        {shown.map((t, idx) => (
          <p key={idx} className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-500 mr-1">{platformLabel(t.platform)}</span>
            {t.title}
            {t.time && <span className="text-slate-400 ml-1">{t.time}</span>}
          </p>
        ))}
      </div>
      {card.topics.length > 6 && (
        <button
          onClick={() => setOpen(!open)}
          className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-violet-600 hover:text-violet-800"
        >
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          {open ? '收起' : `展开全部 ${card.topics.length} 条选题`}
        </button>
      )}
    </div>
  );
}

function ContentCard({
  card,
  onRegenerate,
}: {
  card: Extract<Card, { kind: 'content' }>;
  onRegenerate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const preview = card.text.slice(0, 160);
  return (
    <div className="rounded-xl border border-violet-200 bg-white px-3 py-2.5 mt-1.5">
      <div className="flex items-center gap-1.5">
        <Sparkles size={12} className="text-violet-500" />
        <p className="text-xs font-bold text-slate-800 flex-1 truncate">
          {card.contentType === 'article' ? '文章' : '视频脚本'}：{card.title}
        </p>
        <button
          onClick={onRegenerate}
          className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 hover:text-violet-600 px-1.5 py-0.5 rounded hover:bg-violet-50"
          title="重新生成"
        >
          <RotateCcw size={10} />
          重新生成
        </button>
      </div>
      <p className="text-[11px] text-slate-500 mt-1 whitespace-pre-wrap leading-relaxed">
        {open ? card.text : `${preview}${card.text.length > preview.length ? '…' : ''}`}
      </p>
      {card.text.length > 160 && (
        <button
          onClick={() => setOpen(!open)}
          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-violet-600 hover:text-violet-800"
        >
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          {open ? '收起' : '展开全文'}
        </button>
      )}
    </div>
  );
}

/** 确认卡（FR-A6.3）：删除类双重谨慎 —— 先点「删除」再点红色确认 */
function ConfirmCard({
  confirmation,
  onConfirm,
  onCancel,
}: {
  confirmation: AgentConfirmation;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const done = confirmation.status !== 'pending';
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 mt-1.5 ${
        done
          ? 'border-slate-200 bg-slate-50 opacity-60'
          : confirmation.danger
            ? 'border-rose-300 bg-rose-50/60'
            : 'border-amber-300 bg-amber-50/50'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {confirmation.danger && <AlertTriangle size={13} className="text-rose-500 shrink-0" />}
        <p className={`text-xs font-bold ${confirmation.danger ? 'text-rose-700' : 'text-amber-700'}`}>
          {confirmation.danger ? '不可逆操作 · 请谨慎确认' : '操作确认'}
        </p>
        {done && (
          <span className="text-[9px] font-bold text-slate-400 ml-auto">
            {confirmation.status === 'executed' ? '已执行' : confirmation.status === 'cancelled' ? '已取消' : '已失效'}
          </span>
        )}
      </div>
      <p className="text-[11px] text-slate-700 mt-1.5 leading-relaxed">
        <span className="font-bold">影响范围：</span>
        {confirmation.impact}
      </p>
      {confirmation.preview && (
        <p className="text-[11px] text-slate-500 mt-1 whitespace-pre-wrap leading-relaxed bg-white/70 rounded-lg px-2 py-1.5">
          {confirmation.preview}
        </p>
      )}
      {!done && (
        <div className="flex items-center gap-2 mt-2">
          {confirmation.danger && !armed ? (
            <button
              onClick={() => setArmed(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors"
            >
              删除
            </button>
          ) : (
            <button
              onClick={() => {
                setArmed(false);
                onConfirm();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold text-white transition-colors ${
                confirmation.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {confirmation.danger ? '确认删除（不可撤销）' : '确认执行'}
            </button>
          )}
          <button
            onClick={() => {
              setArmed(false);
              onCancel();
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-500 hover:text-slate-700 transition-colors"
          >
            取消
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ 消息渲染 ------------------------------ */

function MessageBlock({
  msg,
  confirmation,
  onOpenSchedule,
  onNavigateView,
  onRegenerate,
}: {
  msg: AgentMessage;
  confirmation?: AgentConfirmation;
  onOpenSchedule: (id: string) => void;
  onNavigateView: (view: 'calendar' | 'tickets' | 'review') => void;
  onRegenerate: () => void;
}) {
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] bg-blue-600 text-white text-xs font-medium rounded-2xl rounded-br-md px-3 py-2 leading-relaxed whitespace-pre-wrap break-words">
          {msg.text}
        </div>
      </div>
    );
  }
  if (msg.role === 'tool') {
    return (
      <p className="text-[10px] text-slate-300 text-center truncate px-2" title={msg.text}>
        ⚙ 工具调用完成
      </p>
    );
  }
  if (msg.role === 'note') {
    return (
      <p className="text-[10px] text-slate-400 text-center px-2 leading-relaxed whitespace-pre-wrap">
        {msg.text}
      </p>
    );
  }
  // agent
  const card = msg.card;
  return (
    <div className="flex justify-start">
      <div className="max-w-[92%] space-y-1">
        {msg.text && (
          <div className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words bg-white border border-slate-100 rounded-2xl rounded-bl-md px-3 py-2 shadow-sm">
            {msg.text}
          </div>
        )}
        {card?.kind === 'data' && <DataCard card={card} />}
        {card?.kind === 'schedules' && (
          <SchedulesCard card={card} onOpen={onOpenSchedule} />
        )}
        {card?.kind === 'plan' && <PlanCard card={card} />}
        {card?.kind === 'content' && <ContentCard card={card} onRegenerate={onRegenerate} />}
        {card?.kind === 'jump' && (
          <button
            onClick={() => onNavigateView(card.view)}
            className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-700 transition-colors"
          >
            <ExternalLink size={12} />
            {card.label}
          </button>
        )}
        {card?.kind === 'receipt' && (
          <button
            onClick={() => onNavigateView(card.view ?? 'calendar')}
            className="inline-flex items-center gap-1.5 mt-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 hover:underline"
          >
            <ExternalLink size={11} />
            查看日历 →
          </button>
        )}
        {card?.kind === 'confirm' && confirmation && (
          <ConfirmCard
            confirmation={confirmation}
            onConfirm={() => void confirmAgentWrite(confirmation.confirmationId)}
            onCancel={() => cancelAgentWrite(confirmation.confirmationId)}
          />
        )}
        {card?.kind === 'error' && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-3 py-2 mt-1.5">
            <p className="text-[11px] text-rose-600 leading-relaxed break-words">⚠ {card.message}</p>
            {card.canRetry && (
              <button
                onClick={() => void retryLastAgentTurn()}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-800"
              >
                <RotateCcw size={11} />
                重试
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ 主组件 ------------------------------ */

export default function AgentConversation({ activeView, onNavigateView, onCollapse, onNavigateSettings }: Props) {
  const items = useOnlineOpsStore((s) => s.items);
  const opsTickets = useOpsTickets();
  const aiConfigured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));
  const today = todayStr();

  const messages = useOpsAgentStore((s) => s.messages);
  const phase = useOpsAgentStore((s) => s.phase);
  const confirmations = useOpsAgentStore((s) => s.confirmations);
  const hydrate = useOpsAgentStore((s) => s.hydrate);

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // 新消息自动滚底
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, phase]);

  const busy = ACTIVE_PHASES.includes(phase);
  const showWelcome = messages.length === 0;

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

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setInput('');
    void runAgentTurn(text);
  };

  const quickChips: { label: string; icon: typeof BarChart3; prompt: string }[] = [
    { label: '今日待办', icon: ListChecks, prompt: '今天有哪些待办工单？' },
    { label: '本周数据怎么样', icon: BarChart3, prompt: '本周和上周的数据对比怎么样？' },
    { label: '逾期排期', icon: AlarmClock, prompt: '有哪些逾期还没发的排期？' },
    { label: '生成下周计划', icon: Sparkles, prompt: '帮我生成下周的内容计划' },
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
            <p className="text-[10px] text-slate-400">
              {busy ? PHASE_LABEL[phase] ?? '处理中…' : '线上运营 · Agent 面板'}
            </p>
          </div>
          <button
            onClick={onCollapse}
            title="收起助手"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        {/* 消息流 / 欢迎态 */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[280px]">
          {showWelcome ? (
            aiConfigured ? (
              <>
                <div className="flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot size={14} className="text-white" />
                  </div>
                  <div className="text-xs text-slate-700 leading-relaxed bg-white border border-slate-100 rounded-2xl rounded-bl-md px-3 py-2 shadow-sm">
                    你好，我是运营助手 👋 排期、工单、数据表现都可以问我，也可以让我直接调整排期、生成计划（写操作会先出确认卡）。
                  </div>
                </div>

                {/* 运营快照 */}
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

                {/* 快捷指令 */}
                <div>
                  <p className="text-[10px] text-slate-400 mb-1.5">试试问我</p>
                  <div className="flex flex-wrap gap-2">
                    {quickChips.map((chip) => (
                      <button
                        key={chip.label}
                        onClick={() => send(chip.prompt)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600 transition-all"
                      >
                        <chip.icon size={12} />
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 工具视图入口 */}
                <div>
                  <p className="text-[10px] text-slate-400 mb-1.5">工具视图</p>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { label: '日历', icon: CalendarDays, view: 'calendar' as OpsToolView },
                        { label: '工单', icon: ListChecks, view: 'tickets' as OpsToolView },
                        { label: '复盘', icon: BarChart3, view: 'review' as OpsToolView },
                      ]
                    ).map((v) => (
                      <button
                        key={v.view}
                        onClick={() => onNavigateView(v.view)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                          activeView === v.view
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                        }`}
                      >
                        <v.icon size={12} />
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              /* 未配 Key 引导卡（FR-A5） */
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 px-4 py-3.5 mt-2">
                <div className="flex items-center gap-2">
                  <Settings size={16} className="text-blue-500" />
                  <p className="text-sm font-bold text-blue-800">先配置 AI 模型</p>
                </div>
                <p className="text-[11px] text-blue-700 leading-relaxed mt-1.5">
                  运营助手需要调用 AI 模型来理解你的问题、查询数据并执行操作。请先到「设置 - AI 模型服务」填写 API Key。
                </p>
                <button
                  onClick={onNavigateSettings}
                  className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                >
                  <Settings size={12} />
                  去设置
                </button>
              </div>
            )
          ) : (
            messages.map((m) => (
              <MessageBlock
                key={m.id}
                msg={m}
                confirmation={m.card?.kind === 'confirm' ? confirmations[m.card.confirmationId] : undefined}
                onOpenSchedule={(id) => onNavigateView('calendar', id)}
                onNavigateView={(v) => onNavigateView(v)}
                onRegenerate={() => {
                  const card = m.card?.kind === 'content' ? m.card : null;
                  if (card) {
                    void runAgentTurn(
                      `重新为排期《${card.title}》（ID: ${card.scheduleId}）生成${card.contentType === 'article' ? '文章' : '视频脚本'}，覆盖现有内容。`
                    );
                  }
                }}
              />
            ))
          )}
        </div>

        {/* 输入区 */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 focus-within:border-blue-300 transition-colors">
            <input
              value={input}
              disabled={!aiConfigured || (busy && phase !== 'executing' && phase !== 'cancel-requested')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(input);
              }}
              placeholder={
                !aiConfigured
                  ? '请先配置 AI 模型…'
                  : busy && phase !== 'executing'
                    ? '助手处理中，可点击停止…'
                    : phase === 'awaiting-confirm'
                      ? '请先在上方确认或取消操作…'
                      : '问问排期、数据，或让我调整排期…'
              }
              className="flex-1 bg-transparent text-sm outline-none text-slate-700 placeholder:text-slate-400 disabled:cursor-not-allowed min-w-0"
            />
            {busy ? (
              <button
                onClick={() => void stopAgentTurn()}
                title="停止"
                className="p-1.5 rounded-lg bg-rose-500 text-white hover:bg-rose-600 transition-colors shrink-0"
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                onClick={() => send(input)}
                disabled={!input.trim() || !aiConfigured || phase === 'awaiting-confirm'}
                title="发送"
                className="p-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 transition-colors shrink-0"
              >
                <Send size={14} />
              </button>
            )}
          </div>
          {!aiConfigured && (
            <button
              onClick={onNavigateSettings}
              className="mt-2 inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:text-blue-800"
            >
              <MessageCircle size={10} />
              配置 AI 模型后即可对话
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
