/**
 * 溯源抽屉 · 审计事件时间线（与 MCP zhike_trace 审计同源）
 */
import { ScrollText } from 'lucide-react';
import type { CollectTraceResult } from '../../../../../client/shared/contract/collect';

type AuditRow = CollectTraceResult['audit'][number];

export default function TraceAudit({ audit }: { audit: AuditRow[] }) {
  return (
    <div>
      <h4 className="text-[11px] font-bold text-slate-500 mb-2 flex items-center gap-1.5">
        <ScrollText size={12} className="text-slate-400" />
        审计事件
      </h4>
      <div className="space-y-1.5">
        {audit.map((a) => (
          <div key={a.id} className="flex items-start gap-2 text-[11px]">
            <span className="text-slate-400 shrink-0 font-mono text-[10px] mt-0.5">
              {a.at.slice(5, 19).replace('T', ' ')}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-bold shrink-0">{a.event}</span>
            <span className="text-slate-500 break-all">{a.detail}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
