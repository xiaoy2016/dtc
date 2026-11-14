import {
  TrendingUp,
  Eye,
  UserPlus,
  AlertCircle,
  CheckCircle2,
  Edit3,
} from 'lucide-react';
import type { ScheduleItem } from '../../../types';
import { PlatformIcon } from '../Common';
import { formatNumber } from '@/lib/utils';

interface Props {
  metrics: { planned: number; published: number; exposure: number; leads: number; clicks: number };
  progress: number;
  leadRate: string;
  /** delta 为 null 表示「上周无数据、本周从无到有」，不折算百分比 */
  wow: { delta: { exposure: number | null; leads: number | null } };
  overdue: ScheduleItem[];
  week: ScheduleItem[];
  onToggleStatus: (item: ScheduleItem) => void;
  onEdit?: (date: string, item: ScheduleItem) => void;
}

const fmt = (n: number) => formatNumber(n);

/** OP-16：环比统一渲染（null = 从无到有，显示「—」避免语义失真） */
function WowDelta({ value }: { value: number | null }) {
  if (value === null) {
    return <span className="text-xs font-bold mb-1 text-slate-400">—</span>;
  }
  return (
    <span
      className={`text-xs font-bold mb-1 ${
        value > 0 ? 'text-emerald-600' : value < 0 ? 'text-rose-600' : 'text-slate-400'
      }`}
    >
      {value > 0 ? '+' : ''}{value}%
    </span>
  );
}

/** 汇总卡片 + 逾期预警 + 待录入数据清单，自 DataReview 机械搬移 */
export default function DataReviewStats({
  metrics,
  progress,
  leadRate,
  wow,
  overdue,
  week,
  onToggleStatus,
  onEdit,
}: Props) {
  return (
    <>
      {/* 汇总卡片 */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-4 mb-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
              <TrendingUp size={20} />
            </div>
            <span className="text-sm font-bold text-slate-500">执行进度</span>
          </div>
          <div className="flex items-end gap-2">
            <span className="text-2xl font-bold text-slate-900">{progress}%</span>
            <span className="text-xs text-emerald-600 font-bold mb-1">
              {metrics.published}/{metrics.planned} 已发布
            </span>
          </div>
          <div className="mt-3 w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-4 mb-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
              <Eye size={20} />
            </div>
            <span className="text-sm font-bold text-slate-500">本周曝光量</span>
          </div>
          <div className="flex items-end gap-2">
            <span className="text-2xl font-bold text-slate-900">{fmt(metrics.exposure)}</span>
            <span className="text-xs text-slate-400 mb-1">vs 上周</span>
            <WowDelta value={wow.delta.exposure} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-4 mb-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
              <UserPlus size={20} />
            </div>
            <span className="text-sm font-bold text-slate-500">留资线索数</span>
          </div>
          <div className="flex items-end gap-2">
            <span className="text-2xl font-bold text-slate-900">{metrics.leads}</span>
            <span className="text-xs text-slate-400 mb-1">{leadRate}% 留资率</span>
            <span className="ml-auto"><WowDelta value={wow.delta.leads} /></span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-4 mb-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                overdue.length ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              <AlertCircle size={20} />
            </div>
            <span className="text-sm font-bold text-slate-500">待处理异常</span>
          </div>
          <div className="flex items-end gap-2">
            <span className={`text-2xl font-bold ${overdue.length ? 'text-rose-600' : 'text-slate-900'}`}>
              {overdue.length}
            </span>
            <span className="text-xs text-slate-400 mb-1">逾期未发布</span>
          </div>
        </div>
      </div>

      {/* 逾期预警 */}
      {overdue.length > 0 && (
        <div className="bg-white rounded-2xl border border-rose-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-rose-100 flex items-center gap-2">
            <AlertCircle size={16} className="text-rose-500" />
            <h3 className="text-sm font-bold text-slate-900">逾期待发布（需尽快处理）</h3>
          </div>
          <div className="divide-y divide-slate-50">
            {overdue.map((item) => (
              <div key={item.id} className="px-6 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <PlatformIcon platform={item.platform} />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 truncate">{item.title}</p>
                    <p className="text-[11px] text-rose-500">
                      原计划 {item.date} {item.time ?? ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onEdit && (
                    <button
                      onClick={() => onEdit(item.date, item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-600 border border-slate-200 rounded-lg text-xs font-bold hover:bg-slate-50 hover:border-slate-300 transition-colors"
                      title="改期到其他日期"
                    >
                      改期
                    </button>
                  )}
                  <button
                    onClick={() => onToggleStatus(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-100 transition-colors"
                  >
                    <CheckCircle2 size={12} />
                    补录发布
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 待录入数据（已发布但未录入效果数据） */}
      {(() => {
        const needData = week.filter((i) => i.status === 'Published' && (i.exposure ?? 0) === 0);
        if (needData.length === 0) return null;
        return (
          <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-amber-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 size={16} className="text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900">发布后待录入效果数据</h3>
                <span className="px-1.5 py-0.5 bg-amber-100 text-amber-600 text-[10px] font-bold rounded">
                  {needData.length} 条
                </span>
              </div>
              <span className="text-[10px] text-slate-400">录入数据后才能进入 AI 复盘</span>
            </div>
            <div className="divide-y divide-slate-50">
              {needData.map((item) => (
                <div key={item.id} className="px-6 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlatformIcon platform={item.platform} />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-800 truncate">{item.title}</p>
                      <p className="text-[11px] text-amber-600">
                        发布于 {item.date} {item.time ?? ''} · 点击编辑录入曝光/点击/留资
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => onToggleStatus(item)}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 text-amber-700 rounded-lg text-xs font-bold hover:bg-amber-100 transition-colors"
                  >
                    <Edit3 size={12} />
                    录入数据
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </>
  );
}
