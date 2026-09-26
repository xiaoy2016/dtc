/**
 * 功能 1 · 回复匹配区（doc5）：单条评论的 AI 话术匹配
 * 流水线已有 suggestedReply（批分析产出）作为兜底话术；「AI 找回复」按语境产 3 条风格话术。
 * 守卫命中（负面词）黄条提示，话术可编辑后复制。
 */
import { useEffect, useState } from 'react';
import { Copy, Sparkles, Loader2, AlertTriangle, Check } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { CommentLeadRecord } from '../../../../electron/shared/contract';

export default function ReplyPanel({ lead }: { lead: CommentLeadRecord }) {
  const { suggestRepliesFor, repliesByLead, replyLoading, advance } = useMiningStore();
  const suggestions = repliesByLead[lead.id];
  const loading = replyLoading === lead.id;
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState<string | null>(null);

  // 重新匹配产出新建议时清掉上一轮的编辑草稿（避免新话术显示旧编辑内容）
  useEffect(() => {
    setDrafts({});
  }, [suggestions]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('话术已复制，到平台回复后点「标记已回复」');
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    } catch {
      toast.error('复制失败');
    }
  };

  return (
    <div className="rounded-lg border border-cyan-100 bg-cyan-50/40 p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-cyan-700">回复匹配</span>
        <span className="text-[10px] text-cyan-600/70">AI 按评论语境匹配话术，复制后到平台回复</span>
        <div className="flex-1" />
        <button
          onClick={() => void suggestRepliesFor(lead)}
          disabled={loading}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-600 text-white text-xs font-medium hover:bg-cyan-700 disabled:opacity-50"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {suggestions ? '重新匹配' : 'AI 找回复'}
        </button>
      </div>

      {/* 流水线批分析话术（挖掘时已产出） */}
      {lead.suggestedReply && (
        <div className="bg-white border border-slate-200 rounded-lg p-2 flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">流水线话术</span>
            <div className="flex-1" />
            <button
              onClick={() => void handleCopy(lead.suggestedReply, 'pipeline')}
              className="flex items-center gap-1 text-xs text-slate-500 hover:text-cyan-600"
            >
              {copied === 'pipeline' ? <Check size={12} /> : <Copy size={12} />} 复制
            </button>
          </div>
          <div className="text-xs text-slate-700">{lead.suggestedReply}</div>
        </div>
      )}

      {/* AI 匹配的三条风格话术 */}
      {suggestions?.map((s, i) => {
        const text = drafts[i] ?? s.text;
        return (
          <div key={i} className="bg-white border border-slate-200 rounded-lg p-2 flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  'text-[10px] px-1.5 py-0.5 rounded border',
                  s.style === 'hook'
                    ? 'bg-amber-50 text-amber-600 border-amber-100'
                    : s.style === 'professional'
                      ? 'bg-blue-50 text-blue-600 border-blue-100'
                      : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                )}
              >
                {s.styleLabel}
              </span>
              <div className="flex-1" />
              <button
                onClick={() => void handleCopy(text, `s${i}`)}
                className="flex items-center gap-1 text-xs text-slate-500 hover:text-cyan-600"
              >
                {copied === `s${i}` ? <Check size={12} /> : <Copy size={12} />} 复制
              </button>
            </div>
            {s.guardHits.length > 0 && (
              <div className="flex items-start gap-1 text-[11px] text-amber-600">
                <AlertTriangle size={11} className="shrink-0 mt-0.5" />
                <span>命中敏感词：{s.guardHits.join('、')}——请编辑后再使用</span>
              </div>
            )}
            <textarea
              value={text}
              onChange={(e) => setDrafts({ ...drafts, [i]: e.target.value })}
              rows={2}
              className="text-xs p-1.5 rounded border border-slate-100 focus:outline-none focus:border-cyan-300 resize-none bg-slate-50/50"
            />
          </div>
        );
      })}

      {lead.stage === 'New' && (
        <button
          onClick={() => void advance(lead.id, 'Replied', '人工公屏回复后标记')}
          className="self-start text-xs px-2.5 py-1 rounded border border-cyan-300 text-cyan-700 hover:bg-cyan-100"
        >
          已在平台回复？标记已回复
        </button>
      )}
    </div>
  );
}
