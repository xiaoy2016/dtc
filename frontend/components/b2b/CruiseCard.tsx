/**
 * ④ 自主浏览控制卡（V3：直连 useB2bStore + useEmbedBrowser）
 *
 * V3 起只有一条浏览路径：引擎代替人在网站池里慢慢看——
 * 逐站浏览 → 拟人滚动 → 全量摘要 → AI 三段式（看到/发现/总结）→ 弱关联入库。
 * 人盯盘 / 半自动等 V2 模式已移除（用户决策 2026-09-28）。
 * 恢复决策卡（T-F4-005，ADR-0014）：interrupted/paused 残留会话 → 三选项显式决策，引擎永不静默续跑。
 */
import { useEffect, useState } from 'react';
import { Pause, Play, Radar, RotateCcw, ShieldAlert, Square, XCircle } from 'lucide-react';
import { useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { CardHeader, CARD, StatCell } from './shared';
import type { B2bRecoveryItem, B2bRecoveryMode } from '../../../client/shared/contract';

/** 事件 level → 色调与圆点 */
const EVENT_LEVEL: Record<string, { dot: string; text: string }> = {
  info: { dot: 'bg-slate-300', text: 'text-slate-500' },
  warn: { dot: 'bg-amber-400', text: 'text-amber-600' },
  error: { dot: 'bg-rose-400', text: 'text-rose-600' },
  success: { dot: 'bg-emerald-400', text: 'text-emerald-600' },
};

export default function CruiseCard() {
  const {
    sessionInfo, cruiseEvents, sessionBusy, startSession, pauseSession, resumeSession, stopSession, recoverSession,
    sites, resetWorkflow,
  } = useB2bStore();
  const pageUrl = useEmbedBrowser((s) => s.pageUrl);
  const sessionRunning = sessionInfo?.status === 'running';
  const sessionPaused = sessionInfo?.status === 'paused';

  // 恢复决策卡（ADR-0014）：启动时查可恢复会话，有 interrupted/paused 残留则渲染决策卡
  const [recovery, setRecovery] = useState<B2bRecoveryItem | null>(null);
  useEffect(() => {
    let alive = true;
    if (sessionRunning || sessionPaused) { setRecovery(null); return; }
    void bridge.b2bCruiseRecovery.list().then((items) => {
      if (alive) setRecovery(items.length > 0 ? items[0] : null);
    }).catch(() => { /* 浏览器模式降级：无恢复卡 */ });
    return () => { alive = false; };
  }, [sessionRunning, sessionPaused]);

  const handleDecision = async (mode: B2bRecoveryMode) => {
    await recoverSession(mode);
    // terminate 后重查清单（该项消失）；continue/restart 由 running 状态自动隐藏卡片
    if (mode === 'terminate') {
      try {
        const items = await bridge.b2bCruiseRecovery.list();
        setRecovery(items.length > 0 ? items[0] : null);
      } catch { setRecovery(null); }
    }
  };

  return (
    <div className={CARD}>
      <CardHeader
        step="④"
        title="自主浏览"
        desc="网站池逐站浏览 → 拟人滚动 → 看到/发现/总结 → 弱关联入库"
        accent="sky"
      />

      {/* 恢复决策卡（T-F4-005，ADR-0014）：恢复是用户显式决策，引擎永不静默续跑 */}
      {recovery && !sessionRunning && !sessionPaused && (
        <div className="flex flex-col gap-2 border border-amber-200 bg-amber-50/60 rounded-lg p-3">
          <div className="flex items-center gap-2">
            <ShieldAlert size={14} className="text-amber-600 shrink-0" />
            <span className="text-xs font-semibold text-amber-700">
              检测到未完成的浏览会话（{recovery.session.status === 'interrupted' ? '异常中断' : '已暂停'}残留）
            </span>
            <span className="text-[10px] text-amber-500 truncate">
              已看 {recovery.session.stats?.pages ?? 0} 页 · {recovery.session.stats?.leads ?? 0} 条线索 · {recovery.pendingCount} 个未完成节点
            </span>
          </div>
          {recovery.continueBlocked && (
            <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-100 rounded px-2 py-1">
              {recovery.blockReason}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            {!recovery.continueBlocked && (
              <button
                onClick={() => void handleDecision('continue')}
                disabled={sessionBusy}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-40 text-left"
              >
                <Play size={12} className="shrink-0" />
                <span><b>继续</b>——从检查点继续，已完成的页与线索不会重复</span>
              </button>
            )}
            <button
              onClick={() => void handleDecision('restart-incomplete')}
              disabled={sessionBusy}
              className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-100 text-amber-700 border border-amber-300 text-xs font-medium hover:bg-amber-200 disabled:opacity-40 text-left"
            >
              <RotateCcw size={12} className="shrink-0" />
              <span><b>重跑未完成阶段</b>——将重新浏览 {recovery.pendingCount} 个未完成页面：digest 可能重复生成（url_hash 拦截同页重复）、线索按公司幂等不重复</span>
            </button>
            <button
              onClick={() => void handleDecision('terminate')}
              disabled={sessionBusy}
              className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 text-xs font-medium hover:bg-slate-200 disabled:opacity-40 text-left"
            >
              <XCircle size={12} className="shrink-0" />
              <span><b>终止</b>——保留检查点与已产出数据（可后续再决策）</span>
            </button>
          </div>
          <div className="text-[10px] text-amber-500">
            红线：恢复后重新进入站点时，登录墙/验证码/风控页一律暂停并播报，绝不自动重试、绝不硬闯。
          </div>
        </div>
      )}

      {/* V3 自主浏览控制台：唯一的浏览路径 */}
      <div className="flex flex-col gap-2 border border-violet-100 bg-violet-50/40 rounded-lg p-3">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-xs font-semibold text-violet-700 shrink-0">自主浏览 · 网站池</span>
          <span className="text-[10px] text-violet-400 truncate min-w-0">
            引擎按 ICP 关键词在各站搜索/浏览，登录墙自动换站，全程写浏览日志
          </span>
          <div className="flex-1" />
          {!sessionRunning && !sessionPaused && (
            <button
              onClick={() => void startSession()}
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

        {/* 会话统计 */}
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

        {/* 会话结论（结束/停止后常驻展示，用户决策 2026-09-28：跑完要有结论） */}
        {sessionInfo && (sessionInfo.status === 'finished' || sessionInfo.status === 'stopped') && (
          <div className="text-[11px] leading-5 bg-slate-50 rounded-lg px-3 py-2 text-slate-600">
            <div className="font-medium text-slate-700 mb-0.5">
              会话结论：共浏览 {sessionInfo.stats?.pages ?? 0} 页，沉淀 {sessionInfo.stats?.digests ?? 0} 段摘要，入库 {sessionInfo.stats?.leads ?? 0} 条线索
              {sessionInfo.stats?.loginWalls ? `，${sessionInfo.stats.loginWalls} 站遇登录墙` : ''}
              {sessionInfo.stats?.cooldowns ? `，${sessionInfo.stats.cooldowns} 次风控冷却` : ''}。
            </div>
            <div className="text-slate-400">
              完整浏览内容在 ④ 浏览日志逐页回看（含每页摘要与证据）；线索在 ⑤ 线索池（带联系方式与信号）。
              登录过的站越多，下一轮看得越深。
            </div>
          </div>
        )}

        {/* 当前浏览页（引擎驱动的就是右侧浏览器列这一页）；未浏览时给引导 */}
        <div className="flex items-center gap-2 text-xs bg-white rounded-lg px-3 py-2 min-w-0 border border-violet-100">
          <Radar size={13} className={cn('shrink-0', sessionRunning ? 'text-violet-500 animate-pulse' : 'text-slate-400')} />
          <span className="text-slate-500 shrink-0">当前页：</span>
          {pageUrl ? (
            <span className="truncate min-w-0 text-slate-700" title={pageUrl}>{pageUrl}</span>
          ) : (
            <span className="truncate min-w-0 text-slate-400">还没开始——点「开始自主浏览」后引擎在此逐站打开网站池页面；也可先回 ② 选定站点预览</span>
          )}
        </div>

        {/* 实时事件流 */}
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

        {/* 重置工作流：清空全部工作流数据并重建干净站点池 */}
        {!sessionRunning && !sessionPaused && (
          <button
            onClick={() => {
              if (window.confirm('确定重置工作流？将清空 ICP 画像、网站池、浏览日志、线索池，并重建默认站点池。')) {
                void resetWorkflow();
              }
            }}
            className="self-start text-[10px] text-rose-400 hover:text-rose-600 hover:underline"
          >
            重置工作流（清空全部数据）
          </button>
        )}
      </div>
    </div>
  );
}
