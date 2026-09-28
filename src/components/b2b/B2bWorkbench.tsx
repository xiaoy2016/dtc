/**
 * B端获客工作台（智能获客页签 · 六步流水线 UI 主壳）
 *
 * 页面结构（按流水线分页，点击步骤条 / 底部导航切换）：
 *   shared.tsx            公共卡片头 / 空态 / 统计格
 *   PipelineStepBar.tsx   可点击步骤条（直连 store）
 *   IcpCard.tsx           ① 画像页
 *   SourcesCard.tsx       ② 数据源页（单选，选中即在浏览器列打开）
 *   ManualTuneCard.tsx    ③ 人工调整页（浏览器调到目标页面，如评论区）
 *   CruiseCard.tsx        ④ 自动巡航页（对确认页面执行，完成自动进⑤）
 *   CompaniesCard.tsx     ⑤⑥ 线索池 / 入表页
 *
 * 各卡片直连 useB2bStore；壳层只管布局与执行现场事件。
 * 采集使用右侧浏览器列内嵌方案（embed-host 事件驱动），不弹独立窗口。
 */
import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, PanelRightOpen } from 'lucide-react';
import { B2B_STEPS, computeB2bStepFlags, isB2bStepUnlocked, normalizeStepKey, useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import EmbedBrowser from '@/components/mining/parts/EmbedBrowser';
import PipelineStepBar from './PipelineStepBar';
import IcpCard from './IcpCard';
import SitesCard from './SitesCard';
import SourcesCard from './SourcesCard';
import CruiseCard from './CruiseCard';
import BrowseLogPanel from './BrowseLogPanel';
import CompaniesCard from './CompaniesCard';

export default function B2bWorkbench() {
  const step = useB2bStore((s) => s.step);
  const setStep = useB2bStore((s) => s.setStep);
  const icp = useB2bStore((s) => s.icp);
  const selectedSourceId = useB2bStore((s) => s.selectedSourceId);
  const manualConfirmed = useB2bStore((s) => s.manualConfirmed);
  const lastSummary = useB2bStore((s) => s.lastSummary);
  const companies = useB2bStore((s) => s.companies);
  const browserOpen = useEmbedBrowser((s) => s.open);
  const toggleBrowser = useEmbedBrowser((s) => s.toggleBrowser);
  const pageUrl = useEmbedBrowser((s) => s.pageUrl);

  // 模块挂载即加载持久化数据：画像 + 数据源（V2 兼容）+ 网站池 + 线索池；
  // 并订阅引擎事件流（b2b:cruise-event → store.cruiseEvents）
  useEffect(() => {
    const s = useB2bStore.getState();
    void s.loadIcp();
    void s.loadSources(true);
    void s.loadSites();
    void s.loadCompanies();
    void s.loadLogs();
    const off = bridge.on('b2b:cruise-event', (payload) => {
      const ev = payload as import('../../../electron/shared/contract').B2bCruiseEvent;
      useB2bStore.getState().pushCruiseEvent(ev);
    });
    return () => {
      off();
    };
  }, []);

  // 顺序铁律：当前步完成后「下一步」才可点
  const sitesLoadedV3 = useB2bStore((s) => s.sitesLoadedV3);
  const loginConfirmedIds = useB2bStore((s) => s.loginConfirmedIds);
  const allSites = useB2bStore((s) => s.sites);
  const enabledSitesAllLoginConfirmed =
    allSites.filter((s) => s.enabled).length > 0 &&
    allSites.filter((s) => s.enabled).every((s) => loginConfirmedIds.includes(s.id));
  const flags = computeB2bStepFlags({ icp, selectedSourceId, manualConfirmed, lastSummary, companies, sitesLoadedV3, enabledSitesAllLoginConfirmed }, pageUrl);
  const canAdvance = flags[step];

  // 防呆：当前步被锁定（前置状态缺失，如被清空）时回落到首个未完成步
  useEffect(() => {
    if (!isB2bStepUnlocked(step, flags)) {
      const firstIncomplete = B2B_STEPS.find((s) => !flags[s.key]);
      if (firstIncomplete) setStep(firstIncomplete.key);
    }
    // flags 每次渲染都是新对象，仅在 step 被锁定时才触发 setStep，无死循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, flags]);

  // 采集的执行现场（内嵌模式）：主进程挂载/摘除视图时同步托管态（与获客执行台同机制）
  useEffect(() => {
    if (!bridge.isElectron) return;
    const openHosted = useEmbedBrowser.getState().openHosted;
    const endHosted = useEmbedBrowser.getState().endHosted;
    const offAttach = bridge.on('embed-host:attach', (payload) => {
      const p = payload as { title?: string } | null;
      openHosted(p?.title);
    });
    const offDetach = bridge.on('embed-host:detach', () => endHosted());
    return () => {
      offAttach();
      offDetach();
      // 卸载兜底：切走模块页签时 detach 事件无人接收，托管态会永久卡死
      endHosted();
    };
  }, []);

  // 防御：step 若为 V2 兼容键（sources/manual）按归一落位取步骤条信息，避免数组越界崩溃
  const activeStep = normalizeStepKey(step);
  const stepIdx = B2B_STEPS.findIndex((s) => s.key === activeStep);
  const prevStep = stepIdx > 0 ? B2B_STEPS[stepIdx - 1] : null;
  const nextStep = stepIdx < B2B_STEPS.length - 1 ? B2B_STEPS[stepIdx + 1] : null;

  return (
    <div className="w-full flex flex-col lg:flex-row gap-4 items-start">
      <div className="flex flex-col gap-4 flex-1 min-w-0 w-full">
        {/* 步骤条：点击切换页面 */}
        <PipelineStepBar />

        {/* 当前步骤页面 */}
        {step === 'icp' && <IcpCard />}
        {step === 'sites' && <SitesCard />}
        {step === 'cruise' && <CruiseCard />}
        {step === 'logs' && <BrowseLogPanel />}
        {step === 'companies' && <CompaniesCard />}
        {/* V2 兼容路由（步骤条不再展示，直达链接仍可用） */}
        {step === 'sources' && <SourcesCard />}

        {/* 底部翻页导航：上一步 / 当前步说明 / 下一步 */}
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 shadow-sm">
          <button
            onClick={() => prevStep && setStep(prevStep.key)}
            disabled={!prevStep}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs border border-slate-200 text-slate-500 hover:border-slate-400 disabled:opacity-30 disabled:cursor-default"
          >
            <ChevronLeft size={12} /> 上一步
          </button>
          <div
            className="flex-1 text-center text-[11px] text-slate-400 truncate min-w-0"
            title={B2B_STEPS[stepIdx]?.desc ?? ''}
          >
            {B2B_STEPS[stepIdx]?.badge ?? '①'} {B2B_STEPS[stepIdx]?.desc ?? ''}
          </div>
          <button
            onClick={() => nextStep && setStep(nextStep.key)}
            disabled={!nextStep || !canAdvance}
            title={!nextStep ? '已是最后一步' : !canAdvance ? '请先完成当前步骤' : undefined}
            className={
              nextStep && canAdvance
                ? 'flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-white hover:bg-slate-700'
                : 'flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-300 cursor-not-allowed'
            }
          >
            下一步 <ChevronRight size={12} />
          </button>
        </div>
      </div>

      {/* 右列：常驻浏览器列（数据源浏览 / 人工调整 / 巡航执行现场） */}
      {!browserOpen && (
        <button
          onClick={toggleBrowser}
          className="fixed right-4 bottom-4 z-50 flex items-center gap-1.5 px-3 py-2 rounded-full bg-slate-800 text-white text-xs shadow-lg hover:bg-slate-700"
        >
          <PanelRightOpen size={14} /> 打开浏览器列
        </button>
      )}
      {browserOpen && (
        <div className="w-full lg:w-2/3 shrink-0 lg:sticky lg:top-2 min-w-0">
          <EmbedBrowser />
        </div>
      )}
    </div>
  );
}
