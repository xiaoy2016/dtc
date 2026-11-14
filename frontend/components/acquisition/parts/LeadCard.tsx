import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LEVEL_META, type ExtractedLead } from '../shared';

export default function LeadCard({
  lead,
  checked,
  onToggle,
}: {
  lead: ExtractedLead;
  checked: boolean;
  onToggle: () => void;
}) {
  const [showReply, setShowReply] = useState(false);
  const level = LEVEL_META[lead.intentLevel];
  const demandTags = [
    lead.demand.style,
    lead.demand.space,
    lead.demand.timeline,
    lead.demand.city,
    lead.demand.budgetRange,
  ].filter(Boolean) as string[];

  return (
    <div
      className={cn(
        'rounded-xl border p-3 transition-colors',
        checked ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200 bg-white hover:border-slate-300',
        lead.saved && 'opacity-70'
      )}
    >
      <div className="flex items-start gap-2">
        {!lead.saved && (
          <input
            type="checkbox"
            checked={checked}
            onChange={onToggle}
            className="mt-1 w-3.5 h-3.5 accent-blue-600"
          />
        )}
        {lead.saved && (
          <CheckCircle2 size={15} className="mt-1 shrink-0 text-emerald-500" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-bold text-slate-900">{lead.authorName}</span>
            <span className={cn('px-1.5 py-0.5 rounded text-[10px] font-bold border', level.cls)}>
              {level.label} {lead.intentScore}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600 leading-5">{lead.rawContent}</p>
          {lead.signals.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {lead.signals.map((s, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-500">
                  {s}
                </span>
              ))}
            </div>
          )}
          {demandTags.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {demandTags.map((d, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-indigo-50 text-[10px] text-indigo-500">
                  {d}
                </span>
              ))}
            </div>
          )}
          {lead.suggestedReply && (
            <button
              onClick={() => setShowReply((v) => !v)}
              className="mt-1.5 text-[11px] text-blue-600 font-medium hover:underline"
            >
              {showReply ? '收起话术' : '查看建议话术'}
            </button>
          )}
          {showReply && lead.suggestedReply && (
            <p className="mt-1 p-2 rounded-lg bg-amber-50 text-[11px] text-amber-900 leading-5">
              {lead.suggestedReply}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
