/**
 * 功能 2c · 跟进面板（doc5）：评论线索的人工跟进闭环
 * 记录跟进备注 + 下次跟进时间（到期进入跟进台提醒）；时间线倒序展示，逾期红标。
 */
import { useEffect, useState } from 'react';
import { ClipboardList, Send, Check, Trash2 } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { CommentLeadRecord } from '../../../../electron/shared/contract';

/** nextAt → 展示态（逾期/今日/未来） */
function dueMeta(nextAt: string | null): { label: string; cls: string } | null {
  if (!nextAt) return null;
  const t = new Date(nextAt);
  if (Number.isNaN(t.getTime())) return null;
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const dueStr = t.toISOString().slice(0, 10);
  const time = nextAt.length > 10 ? nextAt.slice(11, 16) : '';
  if (t.getTime() < now.getTime() && dueStr !== todayStr) {
    return { label: `逾期 ${dueStr}`, cls: 'bg-rose-50 text-rose-600 border-rose-200' };
  }
  if (dueStr === todayStr) {
    return { label: `今天 ${time}`.trim(), cls: 'bg-blue-50 text-blue-600 border-blue-200' };
  }
  return { label: `待跟进 ${dueStr}${time ? ' ' + time : ''}`, cls: 'bg-slate-50 text-slate-500 border-slate-200' };
}

export default function FollowUpPanel({ lead }: { lead: CommentLeadRecord }) {
  const { followupsByLead, loadFollowups, addFollowup, removeFollowup } = useMiningStore();
  const list = followupsByLead[lead.id];
  const [note, setNote] = useState('');
  const [nextAt, setNextAt] = useState('');

  useEffect(() => {
    if (list === undefined) void loadFollowups(lead.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, list === undefined]);

  const handleAdd = async () => {
    const next = nextAt ? new Date(nextAt).toISOString() : null;
    try {
      const ok = await addFollowup(lead.id, note, next);
      // 仅登记成功后清空输入；失败保留内容供修改重试
      if (ok) {
        setNote('');
        setNextAt('');
      }
    } catch {
      toast.error('跟进记录失败');
    }
  };

  return (
    <div className="rounded-lg border border-amber-100 bg-amber-50/40 p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-amber-700">跟进</span>
        <span className="text-[10px] text-amber-600/70">记录跟进动作；填下次跟进时间会进入「跟进台」提醒</span>
      </div>

      <div className="flex flex-col gap-1.5 bg-white rounded-lg border border-amber-100 p-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="跟进备注，如：已私信发同小区案例，等对方回复"
          className="text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-amber-400 resize-none"
        />
        <div className="flex items-center gap-2">
          <input
            type="datetime-local"
            value={nextAt}
            onChange={(e) => setNextAt(e.target.value)}
            className="text-xs px-2 py-1 rounded border border-slate-200 focus:outline-none focus:border-amber-400"
          />
          <div className="flex-1" />
          <button
            onClick={() => void handleAdd()}
            disabled={!note.trim()}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500 text-white text-xs font-medium hover:bg-amber-600 disabled:opacity-40"
          >
            <Send size={11} /> 记录跟进
          </button>
        </div>
      </div>

      {list && list.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {list.map((f) => {
            const due = dueMeta(f.nextAt);
            return (
              <div key={f.id} className="bg-white rounded-lg border border-slate-200 p-2 flex items-start gap-2">
                <div className="flex-1 flex flex-col gap-0.5">
                  <div className="text-xs text-slate-700">{f.note}</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                    <span>{f.createdAt.slice(0, 16).replace('T', ' ')}</span>
                    {due && !f.done && (
                      <span className={cn('px-1.5 py-0.5 rounded border font-medium', due.cls)}>{due.label}</span>
                    )}
                    {f.done && (
                      <span className="px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-600 border-emerald-100">
                        已完成
                      </span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => void removeFollowup(lead.id, f.id)}
                  title="删除跟进"
                  className="text-slate-300 hover:text-rose-500 mt-0.5"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {list !== undefined && list.length === 0 && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-600/70">
          <ClipboardList size={11} /> 暂无跟进记录——写一条，下次跟进不遗忘
        </div>
      )}
      {list === undefined && (
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <Check size={11} className="animate-pulse" /> 加载中…
        </div>
      )}
    </div>
  );
}
