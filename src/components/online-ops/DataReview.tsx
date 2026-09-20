import { useMemo, useState, useCallback } from 'react';
import {
  BarChart3,
  Eye,
  Loader2,
  Sparkles,
  TrendingUp,
  UserPlus,
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Zap,
  Wand2,
  Edit3,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import type { ScheduleItem, ContentPlatform, OpsPlan } from '../../types';
import {
  selectOverdue,
  selectWeekItems,
  selectWeekMetrics,
  currentWeek,
  todayStr,
  calcWeekOverWeekDelta,
} from '@/store/online-ops';
import { useOnlineOpsStore } from '@/store/online-ops';
import { useSettingsStore } from '@/store/settings';
import { generateOpsReview, type OpsReview } from '@/services/ops-analysis';
import { generateOpsPlan, planToScheduleItems } from '@/services/ops-planning';
import { toast } from '@/components/ui/Toast';
import { PlatformIcon } from './Common';
import { getContentKind } from './content/types';
import OpsPlanCard from './parts/OpsPlanCard';
import { PLATFORM_LABEL, PLATFORM_COLORS } from './shared-constants';
import { Skeleton } from '@/components/ui/primitives';
import { formatNumber } from '@/lib/utils';

const fmt = (n: number) => formatNumber(n);

interface DataReviewProps {
  items: ScheduleItem[];
  onToggleStatus: (item: ScheduleItem) => void;
  onNavigateAcquisition?: () => void;
  onSchedule: (platform: ContentPlatform, title: string) => void;
  /** 打开 ScheduleModal 编辑（改期等） */
  onEdit?: (date: string, item: ScheduleItem) => void;
}

export default function DataReview({
  items,
  onToggleStatus,
  onNavigateAcquisition,
  onSchedule,
  onEdit,
}: DataReviewProps) {
  const week = selectWeekItems(items);
  const metrics = selectWeekMetrics(items);
  const overdue = selectOverdue(items);
  const today = todayStr();
  const weekDays = currentWeek();
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));
  const addDraftItems = useOnlineOpsStore((s) => s.addDraftItems);
  const setOpsPlan = useOnlineOpsStore((s) => s.setOpsPlan);

  const progress = metrics.planned > 0 ? Math.round((metrics.published / metrics.planned) * 100) : 0;
  const leadRate = metrics.clicks > 0 ? ((metrics.leads / metrics.clicks) * 100).toFixed(1) : '0';

  /** 本周 vs 上周环比 */
  const wow = useMemo(() => calcWeekOverWeekDelta(items), [items]);

  const published = useMemo(
    () =>
      week
        .filter((i) => i.status === 'Published')
        .sort((a, b) => (b.leadsCaptured ?? 0) - (a.leadsCaptured ?? 0)),
    [week]
  );

  const platformData = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of published) {
      map.set(i.platform, (map.get(i.platform) ?? 0) + (i.exposure ?? 0));
    }
    return Array.from(map.entries()).map(([platform, value]) => ({
      name: PLATFORM_LABEL[platform as ContentPlatform] ?? platform,
      platform,
      value,
      color: PLATFORM_COLORS[platform as ContentPlatform] ?? '#64748b',
    }));
  }, [published]);

  const totalExposure = platformData.reduce((n, p) => n + p.value, 0);

  /* ---------- AI 复盘 ---------- */
  const [review, setReview] = useState<OpsReview | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const runReview = async () => {
    if (!published.length) return;
    setReviewing(true);
    try {
      setReview(await generateOpsReview(items));
    } catch (e) {
      setReview(null);
      toast.error(`AI 复盘失败：${(e as Error).message}`);
    } finally {
      setReviewing(false);
    }
  };

  /* ---------- 智客飞轮：AI 规划 ---------- */
  const [opsPlan, setLocalOpsPlan] = useState<OpsPlan | null>(null);
  const [planning, setPlanning] = useState(false);

  const runPlan = async () => {
    setPlanning(true);
    try {
      const plan = await generateOpsPlan(items, review);
      setLocalOpsPlan(plan);
      setOpsPlan(plan);
      toast.success(
        published.length
          ? 'AI 已根据本周运营结果生成下周计划'
          : '暂无运营数据，AI 已自动规划运营目标与首期计划'
      );
    } catch (e) {
      toast.error(`AI 规划失败：${(e as Error).message}`);
    } finally {
      setPlanning(false);
    }
  };

  const handleApplyPlan = useCallback(() => {
    if (!opsPlan) return;
    const drafts = planToScheduleItems(opsPlan);
    addDraftItems(drafts);
    toast.success(`已为下周创建 ${drafts.length} 条排期草稿，可在「运营日历」中查看编辑`);
  }, [opsPlan, addDraftItems]);

  const handleScheduleTopic = useCallback(
    (platform: ContentPlatform, title: string) => {
      onSchedule(platform, title);
    },
    [onSchedule]
  );

  return (
    <div className="space-y-6">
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
            <span
              className={`text-xs font-bold mb-1 ${
                wow.delta.exposure > 0 ? 'text-emerald-600' : wow.delta.exposure < 0 ? 'text-rose-600' : 'text-slate-400'
              }`}
            >
              {wow.delta.exposure > 0 ? '+' : ''}{wow.delta.exposure}%
            </span>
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
            <span
              className={`text-xs font-bold mb-1 ml-auto ${
                wow.delta.leads > 0 ? 'text-emerald-600' : wow.delta.leads < 0 ? 'text-rose-600' : 'text-slate-400'
              }`}
            >
              {wow.delta.leads > 0 ? '+' : ''}{wow.delta.leads}%
            </span>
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

      {/* 平台分布 + 内容排行 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h3 className="font-bold text-slate-900 mb-6 flex items-center gap-2">
            <BarChart3 size={18} className="text-blue-600" />
            平台曝光分布
          </h3>
          {totalExposure > 0 ? (
            <>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={platformData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                    <XAxis type="number" hide />
                    <YAxis
                      dataKey="name"
                      type="category"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 12, fill: '#64748b' }}
                      width={60}
                    />
                    <Tooltip
                      cursor={{ fill: 'transparent' }}
                      contentStyle={{
                        borderRadius: '12px',
                        border: 'none',
                        boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
                      }}
                    />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={24}>
                      {platformData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-4 space-y-3">
                {platformData.map((item, idx) => (
                  <div key={idx} className="flex justify-between items-center text-xs">
                    <span className="text-slate-500">{item.name}</span>
                    <span className="font-bold text-slate-900">
                      {totalExposure > 0 ? ((item.value / totalExposure) * 100).toFixed(1) : 0}%
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="py-16 text-center text-xs text-slate-400">
              暂无已发布内容的效果数据
              <br />
              <span className="text-[10px]">在「运营日历」标记发布并录入数据后展示</span>
            </div>
          )}
        </div>

        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <Activity size={18} className="text-blue-600" />
              本周执行明细
            </h3>
            <span className="text-xs text-slate-400">
              {weekDays[0].date.slice(5)} ~ {weekDays[6].date.slice(5)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/50">
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">内容</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">平台</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">时间</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">状态</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-right">效果</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {week.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-6 py-12 text-center text-xs text-slate-400">
                      本周暂无排期，去「运营日历」添加内容
                    </td>
                  </tr>
                )}
                {week.map((item) => {
                  const isPast = item.date < today;
                  const isOverdue = item.status === 'Planned' && isPast;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex flex-col">
                          <span className="text-sm font-bold text-slate-900">{item.title}</span>
                          <span className="text-[10px] text-slate-500">
                            {getContentKind(item) === 'video' ? '短视频' : '图文'} · {item.date.slice(5)}
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <PlatformIcon platform={item.platform} />
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 text-xs text-slate-600">
                          <Clock size={14} className="text-slate-400" />
                          {item.time || '待定'}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        {item.status === 'Published' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-bold rounded-full border border-emerald-100">
                            <CheckCircle2 size={12} />
                            已发布
                          </span>
                        ) : isOverdue ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 text-rose-600 text-[10px] font-bold rounded-full border border-rose-100">
                            <AlertCircle size={12} />
                            逾期
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-600 text-[10px] font-bold rounded-full border border-blue-100">
                            <Clock size={12} />
                            待执行
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right">
                        {item.status === 'Published' ? (
                          <div className="inline-flex items-center gap-4">
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-slate-900">{fmt(item.exposure ?? 0)}</span>
                              <span className="text-[8px] text-slate-400 uppercase">曝光</span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-slate-900">{item.clicks ?? 0}</span>
                              <span className="text-[8px] text-slate-400 uppercase">点击</span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-emerald-600">{item.leadsCaptured ?? 0}</span>
                              <span className="text-[8px] text-slate-400 uppercase">留资</span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* AI 周复盘 */}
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
              {opsPlan ? '重新生成运营计划' : 'AI 生成运营计划'}
            </button>
            <button
              onClick={runReview}
              disabled={reviewing || !published.length || !configured}
              className={`inline-flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-medium transition-colors ${
                reviewing || !published.length || !configured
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
          {configured && !published.length && !review && (
            <p className="text-xs text-slate-400">本周暂无已发布内容，发布并录入数据后再复盘</p>
          )}
          {configured && published.length > 0 && !review && !reviewing && (
            <p className="text-xs text-slate-400">
              基于本周 {published.length} 条已发布内容的效果数据，生成亮点 / 问题 / 下周方向建议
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

      {/* 智客飞轮：AI 下周运营计划 */}
      {opsPlan && (
        <OpsPlanCard
          plan={opsPlan}
          onApply={handleApplyPlan}
          onSchedule={handleScheduleTopic}
        />
      )}

      {/* 智能获客入口 */}
      <div className="bg-blue-50 p-6 rounded-2xl border border-blue-100 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/30">
            <Zap size={24} />
          </div>
          <div>
            <h4 className="font-bold text-slate-900">评论区线索提取</h4>
            <p className="text-sm text-slate-600">
              发布后截取评论区截图，本地 OCR + AI 自动提取意向客户
            </p>
          </div>
        </div>
        <button
          onClick={onNavigateAcquisition}
          className="px-6 py-2 bg-white text-blue-600 text-sm font-bold rounded-xl border border-blue-200 hover:bg-blue-100 transition-colors"
        >
          前往智能获客
        </button>
      </div>
    </div>
  );
}
