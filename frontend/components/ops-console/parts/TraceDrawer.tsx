/**
 * 溯源抽屉（容器）—— 一条数据怎么来的，全程摊开
 *
 * 输入 taskId / datasetId（leadId 由线索管理侧的 LeadDetailDrawer 承担）：
 *   任务链卡（TraceChain）→ 采集记录分页列表（TraceRecords，可切换到单条记录视角）→ 审计时间线（TraceAudit）。
 * 数据来自 zhike_trace 同源查询（collectStore.trace），与 MCP 溯源口径一致。
 */
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Link2, X } from 'lucide-react';
import { bridge } from '@/lib/bridge';
import type { CollectTraceResult } from '../../../../client/shared/contract/collect';
import TraceChain from './trace/TraceChain';
import TraceRecords from './trace/TraceRecords';
import TraceAudit from './trace/TraceAudit';
import { shortId } from '../utils';

export default function TraceDrawer({
  input,
  onClose,
  onTraceDataset,
}: {
  input: { taskId?: string; datasetId?: string };
  onClose: () => void;
  /** 记录行「溯源」→ 切换到该记录的溯源视角（容器替换 input，重新查询） */
  onTraceDataset?: (datasetId: string) => void;
}) {
  const [trace, setTrace] = useState<CollectTraceResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setTrace(null);
    setError(null);
    bridge.collect
      .trace(input)
      .then((r) => { if (alive) setTrace(r); })
      .catch((err) => { if (alive) setError(err instanceof Error ? err.message : String(err)); });
    return () => { alive = false; };
  }, [input]);

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40"
      />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed right-0 top-0 h-full w-[480px] bg-white shadow-2xl z-50 overflow-y-auto"
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Link2 size={18} className="text-blue-500" />
                数据溯源
              </h3>
              <p className="text-[11px] text-slate-400 mt-1">
                采集数据 → 执行任务 → 规则版本 → 审计事件（与 MCP zhike_trace 同源）
              </p>
            </div>
            <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
              <X size={16} />
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-600">
              {error}
            </div>
          )}

          {!error && !trace && <p className="text-xs text-slate-400 py-8 text-center">溯源查询中…</p>}

          {trace && !trace.found && (
            <p className="text-xs text-slate-500 py-8 text-center">{trace.note ?? '未找到溯源痕迹'}</p>
          )}

          {trace?.found && (
            <div className="space-y-6">
              {trace.chains.map((chain) => (
                <TraceChain key={chain.task.id} chain={chain} />
              ))}
              {trace.chains.length === 0 && trace.captureRun && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600">
                  采集通道：RPA/API 作业 <span className="font-mono text-[10px]">{shortId(trace.captureRun.id)}</span>
                  （平台 {trace.captureRun.platform} · 采集 {trace.captureRun.collected} 条 · {trace.captureRun.status}）
                </div>
              )}

              {trace.datasetRows.length > 0 && (
                <TraceRecords records={trace.datasetRows} onTraceDataset={onTraceDataset} />
              )}

              {trace.audit.length > 0 && <TraceAudit audit={trace.audit} />}
            </div>
          )}
        </div>
      </motion.div>
    </>
  );
}
