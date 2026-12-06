/**
 * 意向分级徽标（高/中/低/无关 四档配色）
 * 纯展示组件，无状态。
 */
import type { RpaIntentGrade } from '../../../../client/shared/contract';

const GRADE_META: Record<RpaIntentGrade, { label: string; cls: string }> = {
  high: { label: '高意向', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  medium: { label: '中意向', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  low: { label: '低意向', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  irrelevant: { label: '无关', cls: 'bg-slate-50 text-slate-500 border-slate-200' },
};

export default function GradeBadge({ grade, score }: { grade: RpaIntentGrade; score?: number }) {
  const meta = GRADE_META[grade] ?? GRADE_META.irrelevant;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${meta.cls}`}>
      {meta.label}
      {typeof score === 'number' && <span className="opacity-70">{score}</span>}
    </span>
  );
}
