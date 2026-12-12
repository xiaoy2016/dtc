/**
 * 溯源抽屉 · 任务链卡（任务 → 规则版本 → 条目 → 入库数）
 */
import { useState } from 'react';
import { Camera, Loader2, ExternalLink, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import type { CollectTaskItem, CollectTraceResult } from '../../../../../client/shared/contract/collect';
import { shortId, durationLabel } from '../../utils';

const ITEM_STATUS_CLS: Record<CollectTaskItem['status'], string> = {
  ok: 'text-emerald-600',
  failed: 'text-rose-600',
  pending: 'text-slate-400',
  skipped: 'text-amber-600',
};

/** 任务链 = trace.chains 的元素（内联结构，从结果类型取） */
type Chain = CollectTraceResult['chains'][number];

/** 原文截图查看（点击缩略 → dataUrl 大图 + 系统看图打开原图） */
function EvidenceViewer({ file, onClose }: { file: string; onClose: () => void }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    bridge.collect.evidenceRead(file)
      .then((r) => setDataUrl(r.dataUrl))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-6" onClick={onClose}>
      <div className="max-w-[86vw] max-h-[86vh] flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 text-white text-xs">
          <Camera size={14} className="text-blue-300" />
          <span className="font-medium">采集成功 · 原网站内容截图</span>
          <span className="text-slate-300 font-mono text-[10px] truncate max-w-[280px]">{file}</span>
          {dataUrl && (
            <button
              type="button"
              onClick={() => { void bridge.collect.evidenceOpen(file).catch(() => {}); }}
              className="ml-auto inline-flex items-center gap-1 rounded-md bg-white/10 hover:bg-white/20 px-2 py-1 text-[11px] text-blue-100"
            >
              <ExternalLink size={12} /> 打开原图
            </button>
          )}
          <button type="button" onClick={onClose} className="p-1 hover:bg-white/10 rounded-full"><X size={14} /></button>
        </div>
        <div className="rounded-xl overflow-hidden bg-slate-800 min-h-[120px] flex items-center justify-center">
          {error ? <p className="text-xs text-rose-300 px-6 py-8">{error}</p>
            : dataUrl ? <img src={dataUrl} alt="原文截图" className="max-w-[86vw] max-h-[80vh] object-contain" />
            : (
              <button type="button" onClick={load} className="px-6 py-8 text-xs text-slate-300 hover:text-white inline-flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" /> 加载截图中…
              </button>
            )}
        </div>
      </div>
    </div>
  );
}

/** 条目行截图缩略按钮（v23：采集成功后 captureVisibleTab 留证） */
function EvidenceThumb({ file }: { file: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        title="查看原网站内容截图"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="shrink-0 inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 hover:bg-blue-100"
      >
        <Camera size={11} /> 原文
      </button>
      {open && <EvidenceViewer file={file} onClose={() => setOpen(false)} />}
    </>
  );
}

export default function TraceChain({ chain }: { chain: Chain }) {
  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-100">
        <p className="text-xs font-bold text-slate-700" title={chain.task.id}>
          任务 <span className="font-mono text-[10px] font-normal text-slate-400">{shortId(chain.task.id)}</span>
        </p>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 flex-wrap">
          <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-bold">{chain.task.status}</span>
          <span>
            进度 {chain.task.done}/{chain.task.total}
            {chain.task.failed > 0 && <span className="text-rose-500"> · 失败 {chain.task.failed}</span>}
            {chain.task.skipped > 0 && <span className="text-amber-500"> · 去重跳过 {chain.task.skipped}</span>}
            <span className="text-slate-400"> · 采集 {chain.task.pagesVisited ?? 0} 页 / 翻页 {chain.task.paginates ?? 0} 次</span>
          </span>
          <span className="text-slate-400">
            耗时 {durationLabel(chain.task.createdAt, chain.task.finishedAt)}
          </span>
        </div>
        {chain.rule && (
          <p className="mt-1.5 text-[11px] text-slate-500">
            规则 <b className="text-slate-700">{chain.rule.name}</b>
            <span className="ml-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 font-bold">v{chain.rule.version}</span>
            {chain.rule.startUrls.length > 0 && (
              <span className="ml-2 text-slate-400 truncate inline-block max-w-[240px] align-bottom">
                {chain.rule.startUrls[0]}
              </span>
            )}
          </p>
        )}
        <p className="mt-1 text-[11px] text-slate-500">入库记录 <b className="text-slate-700">{chain.datasetCount}</b> 条</p>
      </div>
      {/* 条目明细（每起始 URL 一行，断点续采进度） */}
      <div className="divide-y divide-slate-50 max-h-[220px] overflow-y-auto">
        {chain.items.map((it, i) => (
          <div key={i} className="px-4 py-2 flex items-center gap-2 text-[11px]">
            <span className={cn('font-bold shrink-0 w-14', ITEM_STATUS_CLS[it.status])}>
              {it.status}
            </span>
            <span className="truncate text-slate-600 flex-1" title={it.url}>{it.url}</span>
            {it.evidencePath && <EvidenceThumb file={it.evidencePath} />}
            {it.error && <span className="text-rose-500 truncate max-w-[120px]" title={it.error}>{it.error}</span>}
          </div>
        ))}
        {chain.items.length === 0 && (
          <p className="px-4 py-3 text-[11px] text-slate-400">无条目明细</p>
        )}
      </div>
    </div>
  );
}
