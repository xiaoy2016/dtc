/**
 * 确认队列：L1 待确认回复 / 私信草稿 —— 需要人的地方一键直达
 */
import { useState } from 'react';
import { Check, X, MessageSquare } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { PUBLIC_PLATFORM_LABELS } from '@/lib/labels';

export default function ConfirmQueue() {
  const { pending, confirmSend, dismissPending } = useMiningStore();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  if (pending.length === 0) return null;

  return (
    <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center gap-2 text-sm font-medium text-amber-700">
        <MessageSquare size={15} />
        待确认互动（{pending.length}）
        <span className="text-xs font-normal text-amber-600/80">发送前最后把关——确认后由 AI 在平台会话内执行</span>
      </div>
      {pending.map((p) => {
        const key = `${p.commentLeadId}:${p.kind}`;
        const text = drafts[key] ?? p.text;
        return (
          <div key={key} className="bg-white border border-amber-100 rounded-lg p-3 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium text-slate-700">{p.authorName}</span>
              <span className="text-slate-400">{PUBLIC_PLATFORM_LABELS[p.platform] ?? p.platform}</span>
              <span
                className={
                  p.kind === 'dm'
                    ? 'px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100'
                    : 'px-1.5 py-0.5 rounded bg-cyan-50 text-cyan-600 border border-cyan-100'
                }
              >
                {p.kind === 'dm' ? '私信' : '公屏回复'}
              </span>
              <div className="flex-1" />
              <button
                onClick={() => void dismissPending(p.commentLeadId, p.kind)}
                className="flex items-center gap-1 text-slate-400 hover:text-rose-500 text-xs"
              >
                <X size={12} /> 忽略
              </button>
            </div>
            <textarea
              value={text}
              onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })}
              rows={2}
              className="text-xs p-2 rounded border border-slate-200 focus:outline-none focus:border-amber-400 resize-none"
            />
            <div>
              <button
                onClick={() => {
                  void confirmSend(p.commentLeadId, p.kind, text).then((ok) => {
                    // 发送成功才清理草稿；失败保留编辑内容供重试
                    if (ok) {
                      setDrafts((d) => {
                        const { [key]: _removed, ...rest } = d;
                        return rest;
                      });
                    }
                  });
                }}
                className="flex items-center gap-1 px-3 py-1 rounded bg-amber-500 text-white text-xs font-medium hover:bg-amber-600"
              >
                <Check size={12} /> 确认发送
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
