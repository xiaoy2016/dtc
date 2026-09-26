/**
 * ④ 自动巡航卡（直连 useB2bStore + useEmbedBrowser）
 *
 * P1-1 两种模式：
 *   人盯盘（默认）：AI 只提炼「人看到的当前页」——点「分析本页」执行一次，翻页后可再点
 *   半自动：对确认页执行拟人滚动 + 逐轮提取 + AI 挑页整站循环（适用结构化站点）
 * 巡航完成 auto 模式自动进 ⑤；humanWatch 留在本步由用户驱动。
 */
import { useState } from 'react';
import { ChevronRight, Eye, Pause, Play, Radar, RotateCcw, Square } from 'lucide-react';
import { useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { cn } from '@/lib/utils';
import type { B2bCruiseEvent } from '../../../electron/shared/contract';
import { CardHeader, CARD, EmptyState, StatCell } from './shared';

/** 进度阶段 → 中文与色调 */
const PHASE: Record<string, { label: string; cls: string }> = {
  loading: { label: '准备', cls: 'text-blue-600' },
  extracting: { label: '滚动提取', cls: 'text-blue-600' },
  analyzing: { label: 'AI 分析', cls: 'text-violet-600' },
  navigating: { label: '跳转页面', cls: 'text-sky-600' },
  done: { label: '完成', cls: 'text-emerald-600' },
  error: { label: '失败', cls: 'text-rose-600' },
};

/** P1-4 事件 level → 色调与圆点 */
const EVENT_LEVEL: Record<string, { dot: string; text: string }> = {
  info: { dot: 'bg-slate-300', text: 'text-slate-500' },
  warn: { dot: 'bg-amber-400', text: 'text-amber-600' },
  error: { dot: 'bg-rose-400', text: 'text-rose-600' },
  success: { dot: 'bg-emerald-400', text: 'text-emerald-600' },
};

const ROUND_OPTIONS = [4, 6, 8, 12] as const;
const PAGE_OPTIONS = [2, 4, 6, 8] as const;

/** P1-4 事件操作按钮：按 action.type 跳到对应步骤 */
function EventAction({ ev, onGo }: { ev: B2bCruiseEvent; onGo: (step: 'icp' | 'manual') => void }) {
  if (!ev.action) return null;
  const go = () => {
    if (ev.action!.type === 'gotoIcp') onGo('icp');
    else if (ev.action!.type === 'gotoManual') onGo('manual');
    // retry：由用户手动再点「分析本页/开始巡航」，无需跳转
  };
  return (
    <button
      onClick={go}
      className="flex items-center gap-0.5 text-[11px] text-blue-600 hover:underline shrink-0"
    >
      {ev.action.label} <ChevronRight size={10} />
    </button>
  );
}

export default function CruiseCard() {
  const {
    cruising, progress, progressText, lastSummary, cruise, cruiseHumanStep, stopCruise, setStep,
    sources, selectedSourceId, cruiseMode, setCruiseMode,
    sessionInfo, cruiseEvents, sessionBusy, startSession, pauseSession, resumeSession, stopSession,
    sites,
  } = useB2bStore();
  const pageUrl = useEmbedBrowser((s) => s.pageUrl);
  const [rounds, setRounds] = useState<number>(6);
  const [maxPages, setMaxPages] = useState<number>(4);
  const [perSitePages, setPerSitePages] = useState<number>(5);
  const [globalMinutes, setGlobalMinutes] = useState<number>(30);
  const isHumanWatch = cruiseMode === 'humanWatch';
  const sessionRunning = sessionInfo?.status === 'running';
  const sessionPaused = sessionInfo?.status === 'paused';

  const selected = sources.find((s) => s.id === selectedSourceId) ?? null;

  // 进度百分比：loading=起跑 4%，extracting=本轮前占比，done=100%
  const pct = progress && progress.total > 0
    ? Math.round(((progress.phase === 'done' ? progress.current : progress.current - 1) / progress.total) * 100)
    : 0;

  if (!pageUrl) {
    return (
      <div className={CARD}>
        <CardHeader step="④" title="自动巡航" desc="对确认后的页面拟人滚动 + 逐轮提取" accent="sky" />
        <EmptyState
          icon={Radar}
          title="还没有确认巡航页面"
          desc="先回 ③ 人工调整，在右侧浏览器列打开并确认目标页面"
        />
        <button
          onClick={() => setStep('manual')}
          className="self-center flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          去 ③ 人工调整
        </button>
      </div>
    );
  }

  return (
    <div className={CARD}>
      <CardHeader
        step="④"
        title="自动巡航"
        desc="对当前页拟人滚动 → 逐轮提取 → 清洗去重 → 信号识别 → 评分入库"
        accent="sky"
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {/* P1-1 模式切换 */}
            <div className="flex items-center rounded-lg border border-slate-200 overflow-hidden text-xs" role="radiogroup" aria-label="巡航模式">
              <button
                role="radio"
                aria-checked={isHumanWatch}
                onClick={() => setCruiseMode('humanWatch')}
                disabled={cruising}
                title="AI 只提炼「人看到的页面」：一页一分析，由你翻页驱动（抖音/快手等强反爬站点推荐）"
                className={cn(
                  'px-2.5 py-1.5 font-medium transition-colors disabled:opacity-50',
                  isHumanWatch ? 'bg-slate-800 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'
                )}
              >
                人盯盘
              </button>
              <button
                role="radio"
                aria-checked={!isHumanWatch}
                onClick={() => setCruiseMode('auto')}
                disabled={cruising}
                title="拟人滚动 + AI 挑页整站循环（招投标/工商等结构化站点适用）"
                className={cn(
                  'px-2.5 py-1.5 font-medium transition-colors disabled:opacity-50',
                  !isHumanWatch ? 'bg-slate-800 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'
                )}
              >
                半自动
              </button>
            </div>
            {/* 轮数/页数仅 auto 模式有意义 */}
            {!isHumanWatch && (
              <>
                <label className="flex items-center gap-1 text-xs text-slate-500">
                  每页轮数
                  <select
                    value={rounds}
                    onChange={(e) => setRounds(Number(e.target.value))}
                    disabled={cruising}
                    className="px-2 py-1 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-blue-400 disabled:opacity-50"
                  >
                    {ROUND_OPTIONS.map((n) => (
                      <option key={n} value={n}>{n} 轮</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 text-xs text-slate-500">
                  站内页数
                  <select
                    value={maxPages}
                    onChange={(e) => setMaxPages(Number(e.target.value))}
                    disabled={cruising}
                    className="px-2 py-1 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-blue-400 disabled:opacity-50"
                  >
                    {PAGE_OPTIONS.map((n) => (
                      <option key={n} value={n}>{n} 页</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {cruising ? (
              <button
                onClick={stopCruise}
                title="巡航将在当前轮次结束后停止"
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-xs font-medium hover:bg-rose-100"
              >
                <span className="w-3 h-3 border-2 border-rose-300 border-t-rose-600 rounded-full animate-spin" />
                {isHumanWatch ? '分析中…' : '停止巡航'}
              </button>
            ) : isHumanWatch ? (
              <button
                onClick={() => void cruiseHumanStep()}
                title="人盯盘：分析你当前看到的这一页（不滚动不翻页），翻页后可再点"
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                <Eye size={12} /> 分析本页
              </button>
            ) : (
              <button
                onClick={() => void cruise(rounds, maxPages)}
                title="AI 驱动：拟人滚动 → 提取 → AI 挑选同源页继续整站巡航"
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                <Play size={12} /> 开始自动巡航
              </button>
            )}
          </div>
        }
      />

      {/* ===== V3 自主浏览控制台（T-12-013..020）：引擎代替人在网站池里慢慢看 ===== */}
      <div className="flex flex-col gap-2 border border-violet-100 bg-violet-50/40 rounded-lg p-3">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-xs font-semibold text-violet-700 shrink-0">自主浏览 · 网站池</span>
          <span className="text-[10px] text-violet-400 truncate min-w-0">
            引擎按 ICP 关键词在各站搜索/浏览，登录墙自动换站，全程写浏览日志
          </span>
          <div className="flex-1" />
          {!sessionRunning && !sessionPaused && (
            <button
              onClick={() => void startSession({ perSitePages, globalMinutes })}
              disabled={sessionBusy || sites.filter((s) => s.enabled).length === 0}
              title="引擎从网站池出发：逐站浏览 → 摘要 → 线索入库"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 disabled:opacity-40"
            >
              <Play size={12} /> 开始自主浏览
            </button>
          )}
          {sessionRunning && (
            <button
              onClick={() => void pauseSession()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-600 border border-amber-200 text-xs font-medium hover:bg-amber-100"
            >
              <Pause size={12} /> 暂停
            </button>
          )}
          {sessionPaused && (
            <button
              onClick={() => void resumeSession()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
            >
              <RotateCcw size={12} /> 恢复
            </button>
          )}
          {(sessionRunning || sessionPaused) && (
            <button
              onClick={() => void stopSession()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-xs font-medium hover:bg-rose-100"
            >
              <Square size={11} /> 停止
            </button>
          )}
        </div>

        {/* 预算快调（T-12-014） */}
        {!sessionRunning && !sessionPaused && (
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
            <label className="flex items-center gap-1">
              每站页数
              <select value={perSitePages} onChange={(e) => setPerSitePages(Number(e.target.value))} className="px-1.5 py-0.5 rounded border border-slate-200 text-[11px]">
                {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n} 页</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1">
              全局时长
              <select value={globalMinutes} onChange={(e) => setGlobalMinutes(Number(e.target.value))} className="px-1.5 py-0.5 rounded border border-slate-200 text-[11px]">
                {[15, 30, 60, 90].map((n) => <option key={n} value={n}>{n} 分钟</option>)}
              </select>
            </label>
            <span className="text-slate-300">节奏永远慢于真人，宁慢勿扰</span>
          </div>
        )}

        {/* 会话统计（T-12-015） */}
        {sessionInfo && (
          <div className="flex items-center gap-4 flex-wrap">
            <StatCell label="已看页面" value={sessionInfo.stats?.pages ?? 0} tone="blue" />
            <StatCell label="摘要段" value={sessionInfo.stats?.digests ?? 0} tone="blue" />
            <StatCell label="线索" value={sessionInfo.stats?.leads ?? 0} tone="emerald" />
            <StatCell label="登录墙" value={sessionInfo.stats?.loginWalls ?? 0} tone="amber" />
            <StatCell label="冷却" value={sessionInfo.stats?.cooldowns ?? 0} tone="amber" />
            <span className={cn(
              'text-[10px] px-1.5 py-0.5 rounded border shrink-0',
              sessionInfo.status === 'running' ? 'bg-emerald-50 text-emerald-600 border-emerald-200' :
              sessionInfo.status === 'paused' ? 'bg-amber-50 text-amber-600 border-amber-200' :
              'bg-slate-100 text-slate-400 border-slate-200'
            )}>
              {sessionInfo.status === 'running' ? '浏览中' : sessionInfo.status === 'paused' ? '已暂停' : sessionInfo.status === 'finished' ? '已完成' : sessionInfo.status}
            </span>
          </div>
        )}

        {/* 实时事件流（T-12-016/018） */}
        {cruiseEvents.length > 0 && (
          <div className="flex flex-col gap-1 max-h-48 overflow-y-auto border-t border-violet-100 pt-2">
            {cruiseEvents.map((e, i) => (
              <div key={i} className="flex items-center gap-2 text-[11px] min-w-0">
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', EVENT_LEVEL[e.level]?.dot ?? 'bg-slate-300')} />
                <span className={cn('truncate min-w-0', EVENT_LEVEL[e.level]?.text ?? 'text-slate-500')} title={e.message}>{e.message}</span>
              </div>
            ))}
          </div>
        )}
        {sites.filter((s) => s.enabled).length === 0 && (
          <div className="text-[11px] text-amber-600">网站池为空或全部停用——回 ② 网站池启用站点后再开始。</div>
        )}
      </div>

      <div className="flex items-center gap-2 text-[10px] text-slate-300">
        <span>—— 以下为 V2 单页模式（人盯盘 / 半自动），与自主浏览并存 ——</span>
      </div>

      {/* 巡航目标 */}
      <div className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2 min-w-0">
        <Radar size={13} className={cn('shrink-0', cruising ? 'text-blue-500 animate-pulse' : 'text-slate-400')} />
        <span className="text-slate-500 shrink-0">目标页：</span>
        <span className="truncate min-w-0 text-slate-700" title={pageUrl}>{pageUrl}</span>
        {selected && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-200 shrink-0">
            {selected.name}
          </span>
        )}
      </div>

      {/* 实时进度：轮次 + 阶段 + 进度条 */}
      {cruising && progress && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="text-slate-400 tabular-nums shrink-0">
              {progress.current}/{progress.total}
            </span>
            <span className="font-medium text-slate-700 truncate min-w-0" title={progress.sourceName}>
              {progress.sourceName}
            </span>
            <span className={cn('shrink-0 font-medium', PHASE[progress.phase]?.cls ?? 'text-slate-500')}>
              {PHASE[progress.phase]?.label ?? progress.phase}
            </span>
            {progress.detail && (
              <span className="text-slate-400 truncate min-w-0" title={progress.detail}>{progress.detail}</span>
            )}
            <span className="flex-1" />
            <span className="text-[10px] text-slate-300 tabular-nums shrink-0">
              {progress.phase === 'done' ? 100 : Math.max(4, pct)}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-500 to-sky-400 transition-all duration-300"
              style={{ width: `${progress.phase === 'done' ? 100 : Math.max(4, pct)}%` }}
            />
          </div>
        </div>
      )}

      {/* 非巡航态的进度文本（完成/失败提示，10s 自动清除） */}
      {!cruising && progressText && (
        <div className="flex items-center gap-2 text-xs text-slate-400">{progressText}</div>
      )}

      {/* 人盯盘模式操作提示 */}
      {isHumanWatch && !cruising && (
        <div className="text-[11px] text-slate-400 leading-5 bg-sky-50/50 border border-sky-100 rounded-lg px-3 py-2">
          人盯盘模式：在右侧浏览器列翻到目标内容 → 点「分析本页」→ AI 提炼该页线索入库 →
          翻下一页再点一次。整个过程由你驱动，AI 只做提炼，绝不自动翻页。
        </div>
      )}

      {/* 最近批次汇总：三格统计 + 明细 */}
      {lastSummary && lastSummary.sources.length > 0 && (
        <div className="flex flex-col gap-2 bg-slate-50 rounded-lg p-3">
          <div className="flex items-center gap-5 flex-wrap">
            <StatCell label="提取条目" value={lastSummary.collected} tone="blue" />
            <StatCell label="新建企业" value={lastSummary.created} tone="emerald" />
            <StatCell label="去重跳过" value={lastSummary.deduped} tone="amber" />
          </div>
          <div className="flex flex-col gap-1 border-t border-slate-200/70 pt-2">
            {lastSummary.sources.map((s) => (
              <div key={s.name} className="flex items-center gap-2 text-[11px] min-w-0">
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full shrink-0',
                    s.error ? 'bg-rose-400' : 'bg-emerald-400'
                  )}
                />
                <span className="font-medium text-slate-600 truncate min-w-0" title={s.name}>
                  {s.name}
                </span>
                <div className="flex-1" />
                {s.error ? (
                  <span className="text-rose-500 truncate max-w-56" title={s.error}>{s.error}</span>
                ) : (
                  <span className="text-slate-400 tabular-nums">提取 {s.count} 条</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* P1-4 结构化事件流：level 色调 + 可操作按钮（优先 events，无则回退 logs） */}
      {lastSummary && (lastSummary.events?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-1.5">
          {lastSummary.events!.map((ev, i) => (
            <div key={i} className="flex items-center gap-2 text-[11px] min-w-0">
              <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', EVENT_LEVEL[ev.level]?.dot ?? 'bg-slate-300')} />
              <span className={cn('truncate min-w-0', EVENT_LEVEL[ev.level]?.text ?? 'text-slate-500')} title={ev.message}>
                {ev.message}
              </span>
              <div className="flex-1" />
              <EventAction ev={ev} onGo={(step) => setStep(step)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
