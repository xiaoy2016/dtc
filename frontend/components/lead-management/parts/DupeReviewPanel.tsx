import { useEffect } from 'react';
import { useLeadsStore } from '@/store/leads';
import { toast } from '@/components/ui/Toast';

const LEVEL_LABELS: Record<string, string> = {
  L1: '信用代码一致',
  L2: '官网域名一致',
  L3: '联系方式一致',
  L4: '名称+地区一致',
  L5: '名称高度相似',
};

const LEVEL_COLORS: Record<string, string> = {
  L1: 'bg-emerald-50 text-emerald-700',
  L2: 'bg-emerald-50 text-emerald-700',
  L3: 'bg-amber-50 text-amber-700',
  L4: 'bg-amber-50 text-amber-700',
  L5: 'bg-slate-100 text-slate-600',
};

/** FR-E9.2 去重复核队列：pending 检测记录逐条处置（合并 / 误报忽略） */
export default function DupeReviewPanel() {
  const dupes = useLeadsStore((s) => s.dupes);
  const dupesLoaded = useLeadsStore((s) => s.dupesLoaded);
  const loadDupes = useLeadsStore((s) => s.loadDupes);
  const resolveDupe = useLeadsStore((s) => s.resolveDupe);
  const items = useLeadsStore((s) => s.items);

  useEffect(() => {
    if (!dupesLoaded) void loadDupes();
  }, [dupesLoaded, loadDupes]);

  if (dupes.length === 0) return null;

  const leadName = (id: string) => items.find((l) => l.id === id)?.name ?? id;

  const handleResolve = async (id: string, action: 'merge' | 'dismiss') => {
    try {
      await resolveDupe(id, action);
      toast.success(action === 'merge' ? '已按候选建档并合并进主记录' : '已忽略该重复候选');
    } catch (e) {
      toast.error(`处置失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-amber-800">
          去重复核队列（{dupes.length} 条待确认）
        </h3>
        <span className="text-xs text-amber-600">中低置信重复不自动合并，逐条确认</span>
      </div>
      <div className="space-y-3">
        {dupes.map((d) => (
          <div key={d.id} className="rounded-lg border border-amber-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${LEVEL_COLORS[d.match.ruleLevel] ?? 'bg-slate-100 text-slate-600'}`}>
                {d.match.ruleLevel} · {LEVEL_LABELS[d.match.ruleLevel] ?? '重复候选'}
              </span>
              <span className="text-sm font-medium">{d.candidate.company}</span>
              <span className="text-xs text-gray-400">→ 疑似「{leadName(d.match.matchedLeadId)}」</span>
            </div>
            <p className="mt-1 text-xs text-gray-500">{d.match.basis}</p>
            {d.candidate.contacts.length > 0 && (
              <p className="mt-0.5 text-xs text-gray-400">候选联系方式：{d.candidate.contacts.join('、')}</p>
            )}
            <div className="mt-2 flex gap-2">
              <button
                onClick={() => void handleResolve(d.id, 'merge')}
                className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700"
              >
                确认合并
              </button>
              <button
                onClick={() => void handleResolve(d.id, 'dismiss')}
                className="rounded-md border border-gray-300 px-3 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                误报忽略
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
