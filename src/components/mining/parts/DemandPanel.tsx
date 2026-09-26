/**
 * 功能 2a · 需求推测卡（doc5）：AI 从评论推测客户需求，辅助决定是否跟进
 * 同 lead 已推测过（缓存命中）直接展示；展示紧急度/预算线索/城市线索/建议动作/推荐钩子。
 */
import { Flame, Loader2, Sparkles, Wallet, MapPin, Zap, Gift } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { URGENCY_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';
import type { CommentLeadRecord } from '../../../../electron/shared/contract';

export default function DemandPanel({ lead }: { lead: CommentLeadRecord }) {
  const { inferDemandFor, demandByLead, demandLoading } = useMiningStore();
  const card = demandByLead[lead.id];
  const loading = demandLoading === lead.id;

  const urgencyCls =
    card?.urgency === 'high'
      ? 'bg-rose-50 text-rose-600 border-rose-100'
      : card?.urgency === 'medium'
        ? 'bg-amber-50 text-amber-600 border-amber-100'
        : 'bg-slate-50 text-slate-500 border-slate-100';

  return (
    <div className="rounded-lg border border-violet-100 bg-violet-50/40 p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-violet-700">需求推测</span>
        <span className="text-[10px] text-violet-600/70">AI 推测该评论是否存在真实需求与跟进价值</span>
        <div className="flex-1" />
        {card && <span className="text-[10px] text-violet-400">已推测（缓存）</span>}
        <button
          onClick={() => void inferDemandFor(lead)}
          disabled={loading}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 disabled:opacity-50"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {card ? '重新推测' : 'AI 推测需求'}
        </button>
      </div>

      {card && (
        <div className="bg-white rounded-lg border border-violet-100 p-2.5 flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Flame size={13} className="text-violet-500" />
            <span className="text-xs font-medium text-slate-800">{card.demandType}</span>
            <span className={cn('text-[10px] px-1.5 py-0.5 rounded border font-bold', urgencyCls)}>
              紧急度 {URGENCY_LABELS[card.urgency] ?? card.urgency}
            </span>
          </div>
          {(card.budgetHint || card.cityHint) && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
              {card.budgetHint && (
                <span className="flex items-center gap-1">
                  <Wallet size={11} className="text-amber-500" /> {card.budgetHint}
                </span>
              )}
              {card.cityHint && (
                <span className="flex items-center gap-1">
                  <MapPin size={11} className="text-emerald-500" /> {card.cityHint}
                </span>
              )}
            </div>
          )}
          {card.nextAction && (
            <div className="flex items-start gap-1 text-[11px] text-slate-600">
              <Zap size={11} className="shrink-0 mt-0.5 text-blue-500" />
              <span>建议动作：{card.nextAction}</span>
            </div>
          )}
          {card.hook && (
            <div className="flex items-start gap-1 text-[11px] text-slate-600">
              <Gift size={11} className="shrink-0 mt-0.5 text-violet-500" />
              <span>推荐钩子：{card.hook}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
