/**
 * 执行台 · 用户行动任务面板（v17.8 Skill 飞轮闭环 / v20 UI 优化）
 *
 * WorkBuddy 建任务 → 用户在这里收到任务 → 开始 / 完成 / 跳过（带结果）→ 结果回流为经验。
 * 状态流转与 MCP zhike_update_action_task 同表同源；done/skipped 必须填执行结果。
 *
 * UI 设计：卡片式任务行 + 左侧状态色条 + 横排操作条；
 * 结果输入默认折叠，点「完成 / 跳过」才展开，保持列表清爽；已完成项结果常驻展示。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Check, CirclePlay, RotateCcw, SkipForward, Sparkles,
  CalendarDays, Flag, Hash, Radio, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import type { ActionTask, ActionTaskStatus } from '../../../../client/shared/contract/action-task';

const STATUS_LABEL: Record<ActionTaskStatus, string> = {
  pending: '待执行',
  in_progress: '执行中',
  done: '已完成',
  skipped: '已跳过',
};

/** 状态 pill + 左侧色条（色条弱化处理，避免整列高饱和） */
const STATUS_STYLE: Record<ActionTaskStatus, { pill: string; bar: string }> = {
  pending: { pill: 'bg-slate-100 text-slate-600', bar: 'border-l-slate-300' },
  in_progress: { pill: 'bg-blue-50 text-blue-600', bar: 'border-l-blue-500' },
  done: { pill: 'bg-emerald-50 text-emerald-600', bar: 'border-l-emerald-500' },
  skipped: { pill: 'bg-amber-50 text-amber-600', bar: 'border-l-amber-400' },
};

const FILTERS: Array<{ value: ActionTaskStatus | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pending', label: '待执行' },
  { value: 'in_progress', label: '执行中' },
  { value: 'done', label: '已完成' },
  { value: 'skipped', label: '已跳过' },
];

/** 内联操作按钮 */
function ActionButton({
  onClick, disabled, tone, children,
}: {
  onClick: () => void;
  disabled?: boolean;
  tone: 'primary' | 'success' | 'ghost';
  children: React.ReactNode;
}) {
  const tones = {
    primary: 'bg-blue-600 text-white hover:bg-blue-700 border-blue-600',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700 border-emerald-600',
    ghost: 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200',
  };
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium',
        'transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
        tones[tone],
      )}
    >
      {children}
    </button>
  );
}

/** 元信息条目（带图标） */
function Meta({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {icon}
      {children}
    </span>
  );
}

export default function ActionTaskPanel({ onError }: { onError?: (msg: string) => void }) {
  const [tasks, setTasks] = useState<ActionTask[]>([]);
  const [filter, setFilter] = useState<ActionTaskStatus | 'all'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resultDraft, setResultDraft] = useState<Record<string, string>>({});
  const [feedbackDraft, setFeedbackDraft] = useState<Record<string, string>>({});
  /** 正在填写结果的任务（折叠式输入） */
  const [composing, setComposing] = useState<{ id: string; target: 'done' | 'skipped' } | null>(null);

  const load = useCallback(async () => {
    try {
      setTasks(await bridge.actionTask.list({ limit: 200 }));
    } catch { /* 轮询失败静默（下个周期重试） */ }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  const apply = async (task: ActionTask, status: ActionTaskStatus, result: string, feedback: string) => {
    setBusyId(task.id);
    try {
      await bridge.actionTask.update(task.id, { status, result, feedback });
      setResultDraft((d) => ({ ...d, [task.id]: '' }));
      setFeedbackDraft((d) => ({ ...d, [task.id]: '' }));
      setComposing(null);
      await load();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : '任务状态更新失败');
    } finally {
      setBusyId(null);
    }
  };

  /** 点完成/跳过：先展开输入区，不立即改状态 */
  const openCompose = (task: ActionTask, target: 'done' | 'skipped') => {
    setComposing({ id: task.id, target });
  };

  const confirmCompose = (task: ActionTask) => {
    if (!composing) return;
    const result = resultDraft[task.id] ?? '';
    if (!result.trim()) {
      onError?.('请填写执行结果（这是飞轮经验的事实依据，完成/跳过前必填）');
      return;
    }
    void apply(task, composing.target, result, feedbackDraft[task.id] ?? '');
  };

  const visible = tasks.filter((t) => filter === 'all' || t.status === filter);
  const pendingCount = tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress').length;

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <header className="flex items-center gap-2 px-5 py-3.5 border-b border-slate-100">
        <Sparkles size={16} className="text-blue-500 shrink-0" />
        <h2 className="text-[15px] font-semibold text-slate-800">我的行动任务</h2>
        <span className="hidden sm:inline text-[13px] text-slate-400">
          WorkBuddy 根据线索策略创建 · 完成后结果回流飞轮
        </span>
        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[13px] font-medium text-blue-600 shrink-0">
          待办 {pendingCount}
        </span>
      </header>

      <div className="flex items-center gap-1 px-4 py-2.5 border-b border-slate-100 bg-slate-50/40">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              'rounded-md px-3 py-1.5 text-[13px] transition-colors',
              filter === f.value
                ? 'bg-slate-800 text-white font-medium shadow-sm'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <Sparkles size={28} className="mx-auto text-slate-200 mb-3" />
          <p className="text-[14px] text-slate-500">
            暂无{filter === 'all' ? '' : STATUS_LABEL[filter]}任务
          </p>
          <p className="mt-1 text-[13px] text-slate-400">
            WorkBuddy 分析线索后会在这里创建行动任务
          </p>
        </div>
      ) : (
        <ul className="space-y-3 p-4">
          {visible.map((t) => {
            const style = STATUS_STYLE[t.status];
            const active = t.status === 'pending' || t.status === 'in_progress';
            const isComposing = composing?.id === t.id;
            return (
              <li
                key={t.id}
                className={cn(
                  'rounded-lg border border-slate-200 border-l-[3px] bg-white p-4',
                  'transition-shadow hover:shadow-sm',
                  style.bar,
                )}
              >
                {/* 标题行：状态 + 优先级 + 任务名 */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={cn('rounded-full px-2 py-0.5 text-[13px] font-medium', style.pill)}>
                    {STATUS_LABEL[t.status]}
                  </span>
                  {t.priority === 'high' && (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[13px] font-medium text-rose-600">
                      高优先
                    </span>
                  )}
                  <span className="text-[15px] font-semibold text-slate-800">{t.title}</span>
                </div>

                {/* 任务说明 */}
                {t.instruction && (
                  <p className="mt-2 text-[14px] leading-relaxed text-slate-600 whitespace-pre-wrap">
                    {t.instruction}
                  </p>
                )}

                {/* 元信息 */}
                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-400">
                  {t.channel && <Meta icon={<Radio size={13} />}>渠道：{t.channel}</Meta>}
                  {t.leadId && <Meta icon={<Hash size={13} />}>线索：{t.leadId}</Meta>}
                  {t.campaignId && <Meta icon={<Flag size={13} />}>战役：{t.campaignId}</Meta>}
                  {t.dueAt && <Meta icon={<CalendarDays size={13} />}>截止：{t.dueAt}</Meta>}
                  {t.completedAt && (
                    <Meta icon={<Check size={13} />}>
                      完成于：{new Date(t.completedAt).toLocaleString('zh-CN')}
                    </Meta>
                  )}
                </div>

                {/* 已完成结果常驻展示 */}
                {t.result && !isComposing && (
                  <div className="mt-3 rounded-md bg-emerald-50/70 border border-emerald-100 px-3 py-2 text-[14px] text-emerald-800">
                    <span className="font-medium">执行结果：</span>{t.result}
                  </div>
                )}
                {t.feedback && !isComposing && (
                  <p className="mt-1.5 text-[13px] text-slate-500">质量反馈：{t.feedback}</p>
                )}

                {/* 横排操作条（右对齐） */}
                {!isComposing && (
                  <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                    {t.status === 'pending' && (
                      <ActionButton tone="primary" disabled={busyId === t.id} onClick={() => void apply(t, 'in_progress', '', feedbackDraft[t.id] ?? '')}>
                        <CirclePlay size={14} /> 开始
                      </ActionButton>
                    )}
                    {active && (
                      <ActionButton tone="success" disabled={busyId === t.id} onClick={() => openCompose(t, 'done')}>
                        <Check size={14} /> 完成
                      </ActionButton>
                    )}
                    {active && (
                      <ActionButton tone="ghost" disabled={busyId === t.id} onClick={() => openCompose(t, 'skipped')}>
                        <SkipForward size={14} /> 跳过
                      </ActionButton>
                    )}
                    {(t.status === 'done' || t.status === 'skipped') && (
                      <ActionButton tone="ghost" disabled={busyId === t.id} onClick={() => void apply(t, 'pending', '', '')}>
                        <RotateCcw size={14} /> 撤销
                      </ActionButton>
                    )}
                  </div>
                )}

                {/* 折叠式结果输入（点完成/跳过才展开） */}
                {isComposing && active && (
                  <div className="mt-3 rounded-lg border border-blue-100 bg-blue-50/40 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[13px] font-medium text-blue-700">
                        {composing.target === 'done' ? '完成' : '跳过'}任务 · 记录执行结果
                      </p>
                      <button
                        type="button"
                        onClick={() => setComposing(null)}
                        className="text-slate-400 hover:text-slate-600"
                        title="取消"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <input
                      autoFocus
                      value={resultDraft[t.id] ?? ''}
                      onChange={(e) => setResultDraft((d) => ({ ...d, [t.id]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') confirmCompose(t); }}
                      placeholder="执行结果 / 实际话术 / 客户反馈（必填，回流为飞轮经验）"
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-[14px] outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                    />
                    <input
                      value={feedbackDraft[t.id] ?? ''}
                      onChange={(e) => setFeedbackDraft((d) => ({ ...d, [t.id]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') confirmCompose(t); }}
                      placeholder="任务质量反馈（可选，供下一轮改进）"
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-[14px] outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                    />
                    <div className="flex justify-end gap-2 pt-1">
                      <ActionButton tone="ghost" onClick={() => setComposing(null)}>取消</ActionButton>
                      <ActionButton
                        tone={composing.target === 'done' ? 'success' : 'primary'}
                        disabled={busyId === t.id}
                        onClick={() => confirmCompose(t)}
                      >
                        <Check size={14} /> 确认{composing.target === 'done' ? '完成' : '跳过'}
                      </ActionButton>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
