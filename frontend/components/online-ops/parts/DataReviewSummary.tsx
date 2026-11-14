import { Loader2, Sparkles, Wand2 } from 'lucide-react';
import type { OpsPlan } from '../../../types';
import type { OpsReview } from '@/services/ops-analysis';
import { PlatformIcon } from '../Common';
import { Skeleton } from '@/components/ui/primitives';

interface Props {
  review: OpsReview | null;
  reviewing: boolean;
  planning: boolean;
  hasOpsPlan: boolean;
  configured: boolean;
  publishedCount: number;
  runReview: () => void;
  runPlan: () => void;
}

/** AI 周复盘面板（含飞轮规划按钮），自 DataReview 机械搬移 */
export default function DataReviewSummary({
  review,
  reviewing,
  planning,
  hasOpsPlan,
  configured,
  publishedCount,
  runReview,
  runPlan,
}: Props) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-slate-100 flex items-center justify-between">
        <h3 className="font-bold text-slate-900 flex items-center gap-2">
          <Sparkles size={18} className="text-blue-500" />
          AI 周复盘
        </h3>
        <div className="flex items-center gap-3">
          {/* 飞轮：AI 规划按钮 */}
          <button
            onClick={runPlan}
            disabled={planning || !configured}
            className={`inline-flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-bold transition-colors ${
              planning || !configured
                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                : 'bg-violet-600 text-white hover:bg-violet-700'
            }`}
          >
            {planning ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
            {hasOpsPlan ? '重新生成运营计划' : 'AI 生成运营计划'}
          </button>
          <button
            onClick={runReview}
            disabled={reviewing || !publishedCount || !configured}
            className={`inline-flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-medium transition-colors ${
              reviewing || !publishedCount || !configured
                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                : 'bg-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {reviewing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {review ? '重新复盘' : '生成本周复盘'}
          </button>
        </div>
      </div>

      <div className="p-6">
        {!configured && (
          <p className="text-xs text-amber-600">
            需要先在「设置」配置 AI 模型（如 DeepSeek）才能使用 AI 复盘和飞轮规划
          </p>
        )}
        {configured && !publishedCount && !review && (
          <p className="text-xs text-slate-400">本周暂无已发布内容，发布并录入数据后再复盘</p>
        )}
        {configured && publishedCount > 0 && !review && !reviewing && (
          <p className="text-xs text-slate-400">
            基于本周 {publishedCount} 条已发布内容的效果数据，生成亮点 / 问题 / 下周方向建议
          </p>
        )}

        {reviewing && (
          <div className="space-y-4">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-12 w-full" />
            <div className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="h-3 w-2/3" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        )}

        {review && (
          <div className="space-y-5">
            {review.summary && (
              <p className="text-sm font-medium text-slate-800 leading-6 bg-slate-50 rounded-xl px-4 py-3">
                {review.summary}
              </p>
            )}
            {review.highlights.length > 0 && (
              <div>
                <p className="text-xs font-bold text-emerald-600 mb-2">本周亮点</p>
                <ul className="space-y-1.5">
                  {review.highlights.map((h, i) => (
                    <li key={i} className="text-xs text-slate-600 flex gap-2">
                      <span className="text-emerald-500 shrink-0">•</span>
                      {h}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {review.problems.length > 0 && (
              <div>
                <p className="text-xs font-bold text-rose-600 mb-2">存在问题</p>
                <ul className="space-y-1.5">
                  {review.problems.map((p, i) => (
                    <li key={i} className="text-xs text-slate-600 flex gap-2">
                      <span className="text-rose-500 shrink-0">•</span>
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {review.suggestions.length > 0 && (
              <div>
                <p className="text-xs font-bold text-blue-600 mb-2">下周方向建议</p>
                <div className="space-y-2">
                  {review.suggestions.map((s, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-3 p-3 rounded-xl bg-blue-50/50 border border-blue-100"
                    >
                      <span className="shrink-0 mt-0.5">
                        <PlatformIcon platform={s.platform as never} />
                      </span>
                      <div className="flex-1">
                        <p className="text-xs font-bold text-slate-800">{s.direction}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{s.reason}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
