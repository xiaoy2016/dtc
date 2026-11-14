/**
 * 获客流水线步骤条（可点击导航，直连 useB2bStore）
 *
 * 五步：① 画像 → ② 数据源（单选）→ ③ 人工调整 → ④ 自动巡航 → ⑤ 线索池。
 * 严格顺序执行：某步解锁 = 之前所有步骤已完成；锁定步骤不可点击并提示前置步骤。
 * 完成步打勾、当前步实心高亮。
 */
import { Check, ChevronRight, Lock } from 'lucide-react';
import { B2B_STEPS, computeB2bStepFlags, isB2bStepUnlocked, normalizeStepKey, useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { cn } from '@/lib/utils';

export default function PipelineStepBar() {
  const step = useB2bStore((s) => s.step);
  const setStep = useB2bStore((s) => s.setStep);
  const icp = useB2bStore((s) => s.icp);
  const selectedSourceId = useB2bStore((s) => s.selectedSourceId);
  const manualConfirmed = useB2bStore((s) => s.manualConfirmed);
  const lastSummary = useB2bStore((s) => s.lastSummary);
  const companies = useB2bStore((s) => s.companies);
  const sitesLoadedV3 = useB2bStore((s) => s.sitesLoadedV3);
  const loginConfirmedIds = useB2bStore((s) => s.loginConfirmedIds);
  const allSites = useB2bStore((s) => s.sites);
  const pageUrl = useEmbedBrowser((s) => s.pageUrl);

  const enabledSitesAllLoginConfirmed =
    allSites.filter((s) => s.enabled).length > 0 &&
    allSites.filter((s) => s.enabled).every((s) => loginConfirmedIds.includes(s.id));
  const flags = computeB2bStepFlags({ icp, selectedSourceId, manualConfirmed, lastSummary, companies, sitesLoadedV3, enabledSitesAllLoginConfirmed }, pageUrl);

  return (
    <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center gap-1 flex-wrap shadow-sm">
      <span className="text-[11px] font-medium text-slate-400 shrink-0 mr-1">获客流水线</span>
      {B2B_STEPS.map((s, i) => {
        const isActive = s.key === normalizeStepKey(step);
        const isDone = flags[s.key];
        // 顺序铁律：前面所有步完成才可点击；首步永远解锁
        const unlocked = i === 0 || B2B_STEPS.slice(0, i).every((p) => flags[p.key]);
        const lockedBy = unlocked ? null : B2B_STEPS[i - 1];
        return (
          <span key={s.key} className="flex items-center gap-1">
            {i > 0 && <ChevronRight size={12} className="text-slate-300 shrink-0" />}
            <button
              onClick={() => unlocked && setStep(s.key)}
              disabled={!unlocked}
              title={
                lockedBy
                  ? `请先完成「${lockedBy.badge} ${lockedBy.label}」`
                  : s.desc
              }
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all',
                !unlocked
                  ? 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed'
                  : isActive
                    ? 'bg-slate-800 text-white border-slate-800 shadow-sm cursor-pointer'
                    : isDone
                      ? 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:border-emerald-300 cursor-pointer'
                      : 'bg-slate-50 text-slate-400 border-slate-200 hover:border-slate-400 hover:text-slate-600 cursor-pointer'
              )}
            >
              {!unlocked ? (
                <Lock size={9} className="shrink-0" />
              ) : isDone && !isActive ? (
                <Check size={10} className="shrink-0" />
              ) : (
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', isActive ? 'bg-white' : 'bg-current opacity-50')} />
              )}
              <span className="shrink-0">{s.badge}</span>
              {s.label}
            </button>
          </span>
        );
      })}
      <div className="flex-1" />
      <span className="text-[10px] text-slate-300 hidden md:inline">按顺序完成，点击已解锁步骤切换</span>
    </div>
  );
}
