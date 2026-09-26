/**
 * ③ 人工调整卡（直连 useB2bStore + useEmbedBrowser）
 *
 * 数据源选中后浏览器列已打开其首页；本步由人工把页面调整到具体目标
 * （如抖音调到视频评论区、百度调到搜索结果页），确认后进入 ④ 自动巡航。
 * 校验：浏览器当前页与所选数据源站点一致性（仅提示不阻断）。
 */
import { ArrowRight, MousePointerClick, RotateCw } from 'lucide-react';
import { useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { CardHeader, CARD, EmptyState } from './shared';

/** 按数据源类型给人工调整建议（P0-8：强化登录前置指引，避免未登录盲跑） */
const TUNE_HINT: Record<string, string> = {
  media: '请先在浏览器列完成登录（扫码或导入 Cookie）→ 输入 ICP 关键词搜索 → 调到评论区或搜索结果列表 → 点「确认页面」',
  bid: '把页面调整到招标公告的检索结果列表页',
  recruit: '把页面调整到职位/公司的搜索结果列表页',
  gongshang: '把页面调整到企业查询结果列表页',
  b2b: '把页面调整到供应商/产品目录列表页',
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export default function ManualTuneCard() {
  const { sources, selectedSourceId, manualConfirmed, confirmManual, setStep } = useB2bStore();
  const pageUrl = useEmbedBrowser((s) => s.pageUrl);
  const openUrl = useEmbedBrowser.getState().openUrl;

  const selected = sources.find((s) => s.id === selectedSourceId) ?? null;

  if (!selected) {
    return (
      <div className={CARD}>
        <CardHeader step="③" title="人工调整" desc="把浏览器页面调整到具体目标" accent="amber" />
        <EmptyState
          icon={MousePointerClick}
          title="还没有选择数据源"
          desc="先回 ② 选择一个数据源（选中会自动在右侧浏览器列打开），再回到这一步调整页面"
        />
        <button
          onClick={() => setStep('sources')}
          className="self-center flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          去 ② 选择数据源 <ArrowRight size={13} />
        </button>
      </div>
    );
  }

  const srcHost = hostOf(selected.url);
  const curHost = pageUrl ? hostOf(pageUrl) : '';
  const mismatch = Boolean(pageUrl && srcHost && curHost && !curHost.endsWith(srcHost.split('.').slice(-2).join('.')));

  return (
    <div className={CARD}>
      <CardHeader
        step="③"
        title="人工调整"
        desc="在右侧浏览器列把页面调整到具体目标，确认后进入自动巡航"
        accent="amber"
      />

      {/* 所选数据源 + 当前页面 */}
      <div className="flex flex-col gap-2 bg-amber-50/40 border border-amber-100 rounded-lg p-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-slate-500 shrink-0">数据源：</span>
          <span className="font-medium text-slate-800 truncate min-w-0">{selected.name}</span>
          <div className="flex-1" />
          <button
            onClick={() => openUrl(selected.url, selected.name)}
            className="flex items-center gap-1 text-[11px] text-blue-600 hover:underline shrink-0"
            title={`重新打开 ${selected.url}`}
          >
            <RotateCw size={11} /> 重开首页
          </button>
        </div>
        <div className="flex items-start gap-2 min-w-0">
          <span className="text-slate-500 shrink-0">当前页：</span>
          {pageUrl ? (
            <span className="truncate min-w-0 text-slate-700" title={pageUrl}>{pageUrl}</span>
          ) : (
            <span className="text-slate-400">右侧浏览器列还没有页面——点上方「重开首页」打开</span>
          )}
        </div>
        {mismatch && (
          <div className="text-[11px] text-amber-600 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            当前页面（{curHost}）与所选数据源（{srcHost}）站点不一致——巡航仍可执行，请确认这是你想要的页面
          </div>
        )}
      </div>

      {/* 调整建议 */}
      <div className="text-xs text-slate-500 leading-5">
        <span className="font-medium text-slate-600">怎么调：</span>
        {TUNE_HINT[selected.type] ?? '把页面调整到列表/结果页（每行一个条目的形态对提取最友好）'}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => {
            // 显式确认是进入 ④ 的唯一途径（④ 步骤锁也依赖此标志）
            confirmManual();
            setStep('cruise');
          }}
          disabled={!pageUrl}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          {manualConfirmed ? '已确认，进入自动巡航' : '确认页面，进入自动巡航'} <ArrowRight size={13} />
        </button>
        {manualConfirmed && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-600 border border-emerald-100">
            页面已确认
          </span>
        )}
        {!pageUrl && <span className="text-[11px] text-slate-400">浏览器列有页面后可确认</span>}
      </div>
    </div>
  );
}
