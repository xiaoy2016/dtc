import React from 'react';
import { Sparkles } from 'lucide-react';
import type { CaptureItem, ExtractedLead } from '@/store/capture';
import LeadCard from './LeadCard';

interface Props {
  item: CaptureItem | null;
  checkedIds: Set<string>;
  onToggle: (id: string) => void;
  onSave: () => void;
}

export default function LeadsPanel({ item, checkedIds, onToggle, onSave }: Props) {
  const hasLeads = item && item.leads.length > 0;
  const isAnalyzed = item?.status === 'analyzed';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden min-h-[300px] flex flex-col">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Sparkles size={15} className="text-blue-500" />
          AI 提取的线索
        </h3>
        {hasLeads && (
          <button
            onClick={onSave}
            className="inline-flex items-center gap-1.5 px-3 h-7 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
          >
            存入线索池
            {checkedIds.size > 0 && `（${checkedIds.size}）`}
          </button>
        )}
      </div>

      <div className="p-3 space-y-2.5 max-h-[600px] overflow-y-auto">
        {!item || (!isAnalyzed && item.leads.length === 0) ? (
          <div className="py-20 text-center text-xs text-slate-400">
            <Sparkles size={22} className="mx-auto mb-2 text-slate-300" />
            {item
              ? item.status === 'error'
                ? `分析失败，可点击「${item.channel === 'text' ? '重新分析' : item.channel === 'ai-mine' ? '重新挖掘' : '重新识别'}」`
                : '等待识别与分析…'
              : 'AI 将从截图或文本中提取潜在客户'}
          </div>
        ) : item.leads.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400">
            未发现有意向的客户内容
          </div>
        ) : (
          item.leads.map((lead: ExtractedLead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              checked={checkedIds.has(lead.id)}
              onToggle={() => onToggle(lead.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}
