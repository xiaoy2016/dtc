/**
 * 执行台 · 获客意图看板（v22 执行台重构）
 *
 * 主线模型：一条获客意图 = 一个任务。WorkBuddy 下发「意图是什么（name）+ 怎么做（goal）」，
 * 客户端只记录执行。每个意图卡片回答四个问题：
 *   ① 意图是什么（name + goal）② 做得怎么样（动作进度条 + 采集记录数）
 *   ③ 有哪些动作（该意图下的行动任务清单，可执行/跳过——结果由插件执行后回写，没有"手动完成"）
 *   ④ 历史意图（done/archived 折叠区）
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Target, ChevronDown, ChevronRight, CirclePlay, SkipForward,
  Camera, X, RotateCcw, Inbox,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import type { ActionTask, ActionTaskStatus } from '../../../../client/shared/contract/action-task';
import type { Campaign, CampaignStatus } from '../../../../client/shared/contract/campaign';

/* ------------------------------ 状态样式 ------------------------------ */

const ACTION_LABEL: Record<ActionTaskStatus, string> = {
  pending: '待执行',
  in_progress: '执行中',
  done: '已完成',
  skipped: '已跳过',
};

const ACTION_PILL: Record<ActionTaskStatus, string> = {
  pending: 'bg-slate-100 text-slate-600',
  in_progress: 'bg-blue-50 text-blue-600',
  done: 'bg-emerald-50 text-emerald-600',
  skipped: 'bg-amber-50 text-amber-600',
};

const INTENT_PILL: Record<CampaignStatus, string> = {
  active: 'bg-blue-50 text-blue-600',
  done: 'bg-emerald-50 text-emerald-600',
  archived: 'bg-slate-100 text-slate-500',
};

const INTENT_LABEL: Record<CampaignStatus, string> = {
  active: '进行中',
  done: '已完成',
  archived: '已归档',
};

/* ------------------------------ 动作行（可执行/跳过） ------------------------------ */

function ActionRow({
  task, busy, onApply, defaultOpen,
}: {
  task: ActionTask;
  busy: boolean;
  onApply: (task: ActionTask, status: ActionTaskStatus, result: string) => void;
  defaultOpen?: boolean;
}) {
  const [composing, setComposing] = useState<'skipped' | null>(null);
  const [draft, setDraft] = useState('');
  const done = task.status === 'done' || task.status === 'skipped';

  return (
    <li className={cn('rounded-lg border border-slate-100 bg-white px-3 py-2.5', done && 'bg-slate-50/60')}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-medium shrink-0', ACTION_PILL[task.status])}>
          {ACTION_LABEL[task.status]}
        </span>
        {task.priority === 'high' && !done && (
          <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-600 shrink-0">高优先</span>
        )}
        <span className={cn('text-[13px] font-medium text-slate-700', done && 'text-slate-500')}>{task.title}</span>
        {task.channel && (
          <span className="text-[12px] text-slate-400 shrink-0">· {task.channel}</span>
        )}
        <span className="ml-auto flex items-center gap-1.5 shrink-0">
          {!done && task.status === 'pending' && (
            <button
              type="button" disabled={busy}
              onClick={() => onApply(task, 'in_progress', '')}
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[12px] font-medium text-blue-600 hover:bg-blue-100 disabled:opacity-50"
            >
              <CirclePlay size={12} /> 执行
            </button>
          )}
          {!done && (
            <button
              type="button" disabled={busy}
              onClick={() => { setComposing('skipped'); setDraft(''); }}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-500 hover:bg-slate-50 disabled:opacity-50"
            >
              <SkipForward size={12} /> 跳过
            </button>
          )}
          {done && (
            <button
              type="button" disabled={busy}
              onClick={() => onApply(task, 'pending', '')}
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[12px] font-medium text-blue-600 hover:bg-blue-100 disabled:opacity-50"
              title={task.status === 'skipped' ? '原因已解决（如已登录平台），回到待执行重新执行' : '撤销当前状态'}
            >
              <RotateCcw size={12} /> {task.status === 'skipped' ? '重试' : '撤销'}
            </button>
          )}
        </span>
      </div>

      {task.instruction && (
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-500 whitespace-pre-wrap">{task.instruction}</p>
      )}
      {task.result && (
        <p className={cn('mt-1.5 rounded-md px-2 py-1.5 text-[12.5px]',
          task.status === 'done' ? 'bg-emerald-50/70 text-emerald-700' : 'bg-amber-50/70 text-amber-700')}>
          <span className="font-medium">{task.status === 'skipped' ? '跳过原因：' : '结果：'}</span>{task.result}
          {task.status === 'skipped' && <span className="ml-1.5 text-amber-500">（原因解决后可点「重试」重新执行）</span>}
        </p>
      )}

      {composing && (
        <div className="mt-2 rounded-md border border-blue-100 bg-blue-50/40 p-2 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-medium text-blue-700">跳过任务 · 记录原因</p>
            <button type="button" onClick={() => setComposing(null)} title="取消">
              <X size={13} className="text-slate-400 hover:text-slate-600" />
            </button>
          </div>
          <input
            autoFocus value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.trim()) { onApply(task, composing, draft); setComposing(null); }
            }}
            placeholder="跳过原因（必填，回流为经验）"
            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-blue-400"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setComposing(null)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[12px] text-slate-500">取消</button>
            <button
              type="button" disabled={busy || !draft.trim()}
              onClick={() => { onApply(task, composing, draft); setComposing(null); }}
              className="rounded-md bg-blue-600 px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
            >
              确认跳过
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/* ------------------------------ 意图卡片 ------------------------------ */

function IntentCard({
  campaign, actions, busy, onApply, defaultOpen,
}: {
  campaign: Campaign;
  actions: ActionTask[];
  busy: boolean;
  onApply: (task: ActionTask, status: ActionTaskStatus, result: string) => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const total = campaign.actionTotal || actions.length;
  const doneN = campaign.actionDone || actions.filter((a) => a.status === 'done').length;
  const pct = total > 0 ? Math.round((doneN / total) * 100) : 0;
  const sortIdx = (t: ActionTask) => (t.status === 'in_progress' ? 0 : t.status === 'pending' ? 1 : 2);
  const sorted = [...actions].sort((a, b) => sortIdx(a) - sortIdx(b) || a.createdAt.localeCompare(b.createdAt));

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* 头：意图名 + 状态 + 进度 */}
      <header className="px-5 py-4 border-b border-slate-100">
        <div className="flex items-center gap-2 flex-wrap">
          <Target size={16} className="text-blue-500 shrink-0" />
          <h3 className="text-[15px] font-semibold text-slate-800">{campaign.name}</h3>
          <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-medium', INTENT_PILL[campaign.status])}>
            {INTENT_LABEL[campaign.status]}
          </span>
          <span className="ml-auto text-[13px] tabular-nums text-slate-500 shrink-0">
            动作 {doneN}/{total}
            {campaign.snapshotCount > 0 && (
              <span className="inline-flex items-center gap-1 ml-3 text-slate-400">
                <Camera size={12} /> 采集 {campaign.snapshotCount} 条
              </span>
            )}
          </span>
        </div>
        {/* 怎么做——WorkBuddy 拆解的规划指引（每行 = 平台 + 捉取什么） */}
        {campaign.goal && (
          <div className="mt-2 rounded-lg bg-blue-50/50 border border-blue-100 px-3 py-2">
            <p className="text-[12px] font-medium text-blue-700 mb-1">规划指引（WorkBuddy 拆解 · 怎么做）：</p>
            {campaign.goal.split('\n').map((line, i) => line.trim() ? (
              <p key={i} className="flex items-start gap-1.5 py-0.5 text-[13px] leading-relaxed text-slate-600">
                <span className="mt-[7px] h-1 w-1 rounded-full bg-blue-400 shrink-0" />
                <span className="whitespace-pre-wrap">{line}</span>
              </p>
            ) : null)}
          </div>
        )}
        {/* 进度条 */}
        <div className="mt-3 flex items-center gap-2">
          <div className="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={cn('h-full rounded-full transition-all', pct >= 100 ? 'bg-emerald-500' : 'bg-blue-500')}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-[12px] tabular-nums text-slate-400 w-10 text-right">{pct}%</span>
        </div>
      </header>

      {/* 动作清单（折叠） */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-5 py-2.5 text-[13px] text-slate-500 hover:bg-slate-50 transition-colors"
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        动作清单（{actions.length} 项）
        <span className="ml-auto text-[12px] text-slate-400">由 WorkBuddy 按意图创建</span>
      </button>
      {open && (
        sorted.length === 0 ? (
          <p className="px-5 pb-4 text-[13px] text-slate-400">该意图暂无动作记录</p>
        ) : (
          <ul className="space-y-2 px-4 pb-4">
            {sorted.map((t) => (
              <ActionRow key={t.id} task={t} busy={busy} onApply={onApply} />
            ))}
          </ul>
        )
      )}
    </section>
  );
}

/* ------------------------------ 意图看板（主线） ------------------------------ */

export default function IntentBoard({ onError }: { onError?: (msg: string) => void }) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [tasks, setTasks] = useState<ActionTask[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, t] = await Promise.all([
        bridge.campaign.list({ limit: 200 }),
        bridge.actionTask.list({ limit: 300 }),
      ]);
      setCampaigns(c);
      setTasks(t);
      setLoaded(true);
    } catch { /* 轮询失败静默 */ }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  const byCampaign = useMemo(() => {
    const m = new Map<string, ActionTask[]>();
    for (const t of tasks) {
      const key = t.campaignId || '(无意图)';
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(t);
    }
    return m;
  }, [tasks]);

  /** 存量游离动作（campaign_id 为空或意图记录缺失）——归入「未关联意图」卡片，不丢数据 */
  const orphans = useMemo(() => {
    const known = new Set(campaigns.map((c) => c.id));
    return tasks.filter((t) => !t.campaignId || (!known.has(t.campaignId) && !(byCampaign.get(t.campaignId)?.length)));
  }, [campaigns, tasks, byCampaign]);

  const orphanCampaign = useMemo<Campaign | null>(() => {
    if (orphans.length === 0) return null;
    return {
      id: '(无意图)', name: '未关联意图的记录动作', goal: '这些动作创建时没有指定获客意图（历史数据）',
      status: 'active', createdBy: '-', createdAt: '', updatedAt: '',
      actionTotal: orphans.length, actionDone: orphans.filter((o) => o.status === 'done').length, snapshotCount: 0,
    };
  }, [orphans]);

  const apply = async (task: ActionTask, status: ActionTaskStatus, result: string) => {
    if (status === 'skipped' && !result.trim()) {
      onError?.('请填写跳过原因（必填，回流为经验）');
      return;
    }
    setBusy(true);
    try {
      await bridge.actionTask.update(task.id, { status, result, feedback: '' });
      await load();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : '任务状态更新失败');
    } finally {
      setBusy(false);
    }
  };

  const active = campaigns.filter((c) => c.status === 'active');
  const history = campaigns.filter((c) => c.status !== 'active');

  if (!loaded) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center">
        <p className="text-[13px] text-slate-400">正在加载获客意图…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 进行中的意图 */}
      {active.length === 0 && !orphanCampaign ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center">
          <Inbox size={30} className="mx-auto text-slate-200 mb-3" />
          <p className="text-[14px] text-slate-500">暂无进行中的获客意图</p>
          <p className="mt-1 text-[13px] text-slate-400">
            WorkBuddy 会先按区域（国内/东南亚/欧洲/美国）拆解获客意图：选平台 → 规划「平台 + 捉取什么」→ 下发意图与动作，执行进度在这里跟踪
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {active.map((c) => (
            <IntentCard
              key={c.id} campaign={c} busy={busy} onApply={apply}
              actions={byCampaign.get(c.id) ?? []} defaultOpen
            />
          ))}
          {orphanCampaign && (
            <IntentCard
              key={orphanCampaign.id} campaign={orphanCampaign} busy={busy} onApply={apply}
              actions={orphans}
            />
          )}
        </div>
      )}

      {/* 历史意图（完成/归档，折叠） */}
      {history.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="w-full flex items-center gap-2 px-5 py-3 text-[14px] font-medium text-slate-600 hover:bg-slate-50"
          >
            {historyOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            历史意图（{history.length}）
          </button>
          {historyOpen && (
            <ul className="divide-y divide-slate-100 px-5 pb-3">
              {history.map((c) => {
                const acts = byCampaign.get(c.id) ?? [];
                const doneN = c.actionDone || acts.filter((a) => a.status === 'done').length;
                const total = c.actionTotal || acts.length;
                return (
                  <li key={c.id} className="py-2.5">
                    <div className="flex items-center gap-2 flex-wrap text-[13px]">
                      <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-medium', INTENT_PILL[c.status])}>
                        {INTENT_LABEL[c.status]}
                      </span>
                      <span className="font-medium text-slate-700">{c.name}</span>
                      <span className="text-slate-400 tabular-nums">动作 {doneN}/{total}</span>
                      <span className="ml-auto text-[12px] text-slate-400">
                        更新于 {c.updatedAt.slice(0, 10)}
                      </span>
                    </div>
                    {c.goal && <p className="mt-1 text-[12.5px] text-slate-400 truncate">{c.goal}</p>}
                    {acts.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {acts.map((t) => (
                          <ActionRow key={t.id} task={t} busy={busy} onApply={apply} />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
