/**
 * 跟进台（doc5 功能 2 收口页）：到期/逾期跟进清单
 * 逾期置顶红标；一键完结；从评论浏览的跟进面板添加的 next_at 到期后出现在这里。
 */
import { useEffect, useState } from 'react';
import { AlarmClock, Check, Loader2 } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { PUBLIC_PLATFORM_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';

export default function FollowUpDesk() {
  const { dueFollowups, loadDueFollowups, completeFollowup, items, loaded } = useMiningStore();
  const [completing, setCompleting] = useState<string | null>(null);

  useEffect(() => {
    void loadDueFollowups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** leadId → 线索概要（items 缺失时懒查主进程） */
  const leadOf = (leadId: string) => {
    return items.find((i) => i.id === leadId) ?? null;
  };

  const now = Date.now();
  const sorted = [...dueFollowups].sort((a, b) => {
    const aOver = new Date(a.nextAt ?? '').getTime() < now ? 0 : 1;
    const bOver = new Date(b.nextAt ?? '').getTime() < now ? 0 : 1;
    return aOver - bOver || (a.nextAt ?? '').localeCompare(b.nextAt ?? '');
  });

  const handleComplete = async (id: string) => {
    setCompleting(id);
    await completeFollowup(id);
    setCompleting(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-2">
        <AlarmClock size={15} className="text-amber-500" />
        <span className="text-sm font-medium text-slate-700">到期跟进</span>
        <span className="text-xs text-slate-400">
          {sorted.length > 0 ? `${sorted.length} 条待跟进（逾期排前）` : '没有到期跟进'}
        </span>
      </div>

      {sorted.length === 0 && (
        <div className="text-sm text-slate-400 py-12 text-center border border-dashed border-slate-200 rounded-xl">
          暂无到期跟进——去「回复匹配 / 需求与证据」展开一条评论线索，在「跟进」面板记录并设置下次跟进时间
        </div>
      )}

      {sorted.map((f) => {
        const lead = leadOf(f.leadId);
        const overdue = new Date(f.nextAt ?? '').getTime() < now;
        return (
          <FollowUpRow
            key={f.id}
            note={f.note}
            nextAt={f.nextAt}
            overdue={overdue}
            authorName={lead?.authorName ?? ''}
            platformLabel={lead ? PUBLIC_PLATFORM_LABELS[lead.platform] ?? lead.platform : ''}
            commentText={lead?.commentText ?? ''}
            missing={!lead && loaded}
            completing={completing === f.id}
            onComplete={() => void handleComplete(f.id)}
          />
        );
      })}
    </div>
  );
}

function FollowUpRow(props: {
  note: string;
  nextAt: string | null;
  overdue: boolean;
  authorName: string;
  platformLabel: string;
  commentText: string;
  missing: boolean;
  completing: boolean;
  onComplete: () => void;
}) {
  void props.missing;
  return (
    <div
      className={cn(
        'bg-white border rounded-xl p-4 flex flex-col gap-2',
        props.overdue ? 'border-rose-200' : 'border-slate-200'
      )}
    >
      <div className="flex items-center gap-2 flex-wrap">
        {props.authorName ? (
          <>
            <span className="font-medium text-sm text-slate-800">{props.authorName}</span>
            {props.platformLabel && (
              <span className="text-[10px] text-slate-400">{props.platformLabel}</span>
            )}
          </>
        ) : (
          <span className="text-xs text-slate-400">线索详情不可见（可能已删除）</span>
        )}
        <div className="flex-1" />
        <span
          className={cn(
            'text-[10px] px-1.5 py-0.5 rounded border font-medium',
            props.overdue
              ? 'bg-rose-50 text-rose-600 border-rose-200'
              : 'bg-blue-50 text-blue-600 border-blue-200'
          )}
        >
          {props.overdue ? '逾期 ' : '到期 '}
          {(props.nextAt ?? '').slice(0, 16).replace('T', ' ')}
        </span>
        <button
          onClick={props.onComplete}
          disabled={props.completing}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
        >
          {props.completing ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
          完成
        </button>
      </div>
      {props.commentText && (
        <div className="text-xs text-slate-400 line-clamp-1">「{props.commentText}」</div>
      )}
      <div className="text-xs text-slate-700">{props.note}</div>
    </div>
  );
}
