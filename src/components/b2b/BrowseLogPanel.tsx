/**
 * ④ 浏览日志面板（V3，R4 一等公民）
 *
 * 时间线：引擎每一步浏览动作（去了哪/看了什么/停多久/为何跳过）全程留痕；
 * 详情抽屉：全量 digest + AI 三段式摘要（看到/发现/总结）+ 相关性徽章 + 反馈按钮；
 * 筛选：站点 / 动作；导出 JSON/CSV；按留存天数清理。
 */
import { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, ScrollText, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { B2B_SOURCE_TYPE_LABELS, useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { cn } from '@/lib/utils';
import type { B2bBrowseAction, B2bRelevance } from '../../../electron/shared/contract';
import { CardHeader, CARD, EmptyState } from './shared';

const ACTION_LABELS: Record<B2bBrowseAction, string> = {
  'session-start': '会话开始',
  'session-end': '会话结束',
  'site-enter': '进入站点',
  'page-loaded': '打开页面',
  browsed: '浏览',
  summarized: '已摘要',
  'login-wall': '登录墙',
  rerouted: '已换页/换站',
  cooldown: '风控冷却',
  'skipped-budget': '预算跳过',
  'empty-page': '空页面',
  'lead-found': '发现线索',
};

const ACTION_CLS: Partial<Record<B2bBrowseAction, string>> = {
  'login-wall': 'bg-amber-50 text-amber-600 border-amber-200',
  rerouted: 'bg-sky-50 text-sky-600 border-sky-200',
  cooldown: 'bg-rose-50 text-rose-600 border-rose-200',
  'lead-found': 'bg-emerald-50 text-emerald-600 border-emerald-200',
  summarized: 'bg-violet-50 text-violet-600 border-violet-200',
};

const RELEVANCE_META: Record<B2bRelevance, { label: string; cls: string }> = {
  relevant: { label: '相关', cls: 'bg-emerald-50 text-emerald-600 border-emerald-200' },
  partial: { label: '部分相关', cls: 'bg-amber-50 text-amber-600 border-amber-200' },
  noise: { label: '无关已放弃', cls: 'bg-slate-100 text-slate-400 border-slate-200' },
};

/** AI 三段式摘要视图（T-12-030/031）：看到/发现/总结 */
export function SummaryView({
  saw, found, summary, relevance, relevanceScore,
}: { saw: string; found: string[]; summary: string; relevance?: B2bRelevance; relevanceScore?: number }) {
  if (!saw && found.length === 0 && !summary) return null;
  const rel = relevance ? RELEVANCE_META[relevance] : null;
  return (
    <div className="flex flex-col gap-1.5 bg-violet-50/40 border border-violet-100 rounded-lg p-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-600">AI 三段式</span>
        {rel && <span className={cn('text-[10px] px-1.5 py-0.5 rounded border', rel.cls)}>{rel.label}{typeof relevanceScore === 'number' ? ` ${relevanceScore}` : ''}</span>}
      </div>
      {saw && <div className="text-[11px] text-slate-600"><span className="font-medium text-violet-600">看到：</span>{saw}</div>}
      {found.length > 0 && (
        <div className="text-[11px] text-slate-600">
          <span className="font-medium text-violet-600">发现：</span>
          <ul className="list-disc list-inside">{found.map((f, i) => <li key={i}>{f}</li>)}</ul>
        </div>
      )}
      {summary && <div className="text-[11px] text-slate-600"><span className="font-medium text-violet-600">总结：</span>{summary}</div>}
    </div>
  );
}

export default function BrowseLogPanel() {
  const {
    sites, browseLogs, logFilters, loadLogs, setLogFilters,
    selectedLogDetail, loadLogDetail, clearSelectedLog, setLogFeedback, purgeLogs,
  } = useB2bStore();
  const openUrl = useEmbedBrowser((s) => s.openUrl);
  const [exporting, setExporting] = useState(false);

  useEffect(() => { void loadLogs(); }, [loadLogs]);

  const siteName = (siteId: string) => (sites.find((s) => s.id === siteId)?.name ?? siteId) || '—';

  const doExport = async (format: 'json' | 'csv') => {
    setExporting(true);
    try {
      const { path } = await (await import('@/lib/bridge')).bridge.b2bBlog.exportLogs({
        format,
        sessionId: logFilters.sessionId,
        siteId: logFilters.siteId,
      });
      if (path) alert(`已导出到：${path}`);
    } catch (e) {
      alert((e as Error).message || '导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className={CARD}>
      <CardHeader
        step="④"
        title="浏览日志"
        desc="引擎代替你浏览的全程留痕：能看则看，无关的放弃但留记录"
        accent="amber"
        actions={
          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={() => void doExport('json')} disabled={exporting} className="flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-slate-200 text-slate-500 hover:border-slate-400 disabled:opacity-40">
              <Download size={10} /> JSON
            </button>
            <button onClick={() => void doExport('csv')} disabled={exporting} className="flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-slate-200 text-slate-500 hover:border-slate-400 disabled:opacity-40">
              <Download size={10} /> CSV
            </button>
            <button
              onClick={() => { if (window.confirm('清理 30 天前的浏览日志？')) void purgeLogs(30); }}
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-slate-200 text-slate-400 hover:text-rose-500 hover:border-rose-200"
            >
              <Trash2 size={10} /> 清理
            </button>
          </div>
        }
      />

      {/* 筛选行（T-12-023..025） */}
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <select
          value={logFilters.siteId ?? ''}
          onChange={(e) => setLogFilters({ ...logFilters, siteId: e.target.value || undefined })}
          className="px-2 py-1 rounded-lg border border-slate-200 text-xs"
        >
          <option value="">全部站点</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select
          value={logFilters.action ?? ''}
          onChange={(e) => setLogFilters({ ...logFilters, action: (e.target.value || undefined) as B2bBrowseAction | undefined })}
          className="px-2 py-1 rounded-lg border border-slate-200 text-xs"
        >
          <option value="">全部动作</option>
          {(Object.keys(ACTION_LABELS) as B2bBrowseAction[]).map((k) => (
            <option key={k} value={k}>{ACTION_LABELS[k]}</option>
          ))}
        </select>
        <span className="text-[11px] text-slate-400 tabular-nums">共 {browseLogs.total} 条</span>
      </div>

      {browseLogs.items.length === 0 && (
        <EmptyState icon={ScrollText} title="暂无浏览日志" desc="回 ③ 开一次自主巡航，引擎的每一步都会记录在这里" />
      )}

      {/* 时间线（T-12-021/022） */}
      <div className="flex flex-col gap-1.5 max-h-[420px] overflow-y-auto pr-1">
        {browseLogs.items.map((l) => {
          const actCls = ACTION_CLS[l.action];
          const hasDetail = Boolean(l.digestId);
          return (
            <div
              key={l.id}
              role="button"
              tabIndex={0}
              onClick={() => hasDetail && void loadLogDetail(l.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' && hasDetail) void loadLogDetail(l.id); }}
              className={cn(
                'border rounded-lg px-3 py-2 flex items-center gap-2 min-w-0 text-[11px]',
                hasDetail ? 'cursor-pointer hover:border-slate-300 bg-white' : 'bg-slate-50/60 border-slate-100'
              )}
            >
              <span className="text-slate-300 tabular-nums shrink-0" title={l.visitedAt}>
                {new Date(l.visitedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <span className={cn('px-1.5 py-0.5 rounded border shrink-0', actCls ?? 'bg-slate-100 text-slate-500 border-slate-200')}>
                {ACTION_LABELS[l.action]}
              </span>
              <span className="text-slate-500 shrink-0" title={siteName(l.siteId)}>{siteName(l.siteId)}</span>
              <span className="truncate min-w-0 text-slate-600" title={l.url}>{l.title || l.url}</span>
              {l.relevance && (
                <span className={cn('shrink-0 px-1.5 py-0.5 rounded border', RELEVANCE_META[l.relevance].cls)}>
                  {RELEVANCE_META[l.relevance].label}
                </span>
              )}
              {typeof l.dwellMs === 'number' && l.dwellMs > 0 && (
                <span className="text-slate-300 tabular-nums shrink-0">{Math.round(l.dwellMs / 1000)}s</span>
              )}
              <div className="flex-1" />
              {hasDetail && <FileText size={11} className="text-slate-300 shrink-0" />}
            </div>
          );
        })}
      </div>

      {/* 详情抽屉（T-12-026/027/033） */}
      {selectedLogDetail && (
        <div className="border border-amber-200 bg-amber-50/30 rounded-lg p-3 flex flex-col gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-700 truncate min-w-0">{selectedLogDetail.log.title || selectedLogDetail.log.url}</span>
            <div className="flex-1" />
            <button
              onClick={() => { if (selectedLogDetail.log.url) openUrl(selectedLogDetail.log.url, '来源页面'); }}
              className="flex items-center gap-1 text-[11px] text-blue-600 hover:underline shrink-0"
            >
              <ExternalLink size={10} /> 打开该页
            </button>
            <button onClick={clearSelectedLog} className="text-[11px] text-slate-400 hover:text-slate-600 shrink-0">收起</button>
          </div>
          {selectedLogDetail.summary && (
            <SummaryView
              saw={selectedLogDetail.summary.saw}
              found={selectedLogDetail.summary.found}
              summary={selectedLogDetail.summary.summary}
              relevance={selectedLogDetail.summary.relevance}
              relevanceScore={selectedLogDetail.summary.relevanceScore}
            />
          )}
          {selectedLogDetail.digest && selectedLogDetail.digest.blocks.length > 0 && (
            <details className="text-[11px] text-slate-500">
              <summary className="cursor-pointer select-none">页面内容摘要（{selectedLogDetail.digest.blocks.length} 段）</summary>
              <div className="mt-1 flex flex-col gap-1 max-h-56 overflow-y-auto">
                {selectedLogDetail.digest.blocks.map((b, i) => (
                  <div key={i} className="bg-white rounded border border-slate-100 px-2 py-1 text-slate-600">{b}</div>
                ))}
              </div>
            </details>
          )}
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            这页内容对你的 ICP 有价值吗：
            <button
              onClick={() => void setLogFeedback(selectedLogDetail.log.id, 'up')}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-emerald-200 text-emerald-600 hover:bg-emerald-50"
            >
              <ThumbsUp size={10} /> 相关
            </button>
            <button
              onClick={() => void setLogFeedback(selectedLogDetail.log.id, 'down')}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 text-slate-400 hover:bg-slate-50"
            >
              <ThumbsDown size={10} /> 不相关
            </button>
            {selectedLogDetail.log.feedback && (
              <span className="text-slate-300">（已记录：{selectedLogDetail.log.feedback === 'up' ? '相关' : '不相关'}）</span>
            )}
          </div>
        </div>
      )}

      {/* 图例说明（T-12-068 帮助文案） */}
      <div className="text-[10px] text-slate-300 leading-4">
        「无关已放弃」= 引擎看过但按 ICP 判断不入线索池；内容仍在本页可回看——能看则看，放弃也留痕。
        {sites.length > 0 && ` 当前站点类型：${sites.map((s) => B2B_SOURCE_TYPE_LABELS[s.type] ?? s.type).filter((v, i, a) => a.indexOf(v) === i).join('/')}`}
      </div>
    </div>
  );
}
