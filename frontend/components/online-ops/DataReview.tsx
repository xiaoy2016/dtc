import { useMemo, useState, useCallback } from 'react';
import { Zap } from 'lucide-react';
import type { ScheduleItem, ContentPlatform } from '../../types';
import {
  selectOverdue,
  selectWeekItems,
  selectWeekMetrics,
  currentWeek,
  todayStr,
  calcWeekOverWeekDelta,
} from '@/store/online-ops';
import { useOnlineOpsStore } from '@/store/online-ops';
import { useOpsTicketsStore } from '@/store/ops-tickets';
import { useSettingsStore } from '@/store/settings';
import { generateOpsReview, type OpsReview } from '@/services/ops-analysis';
import { generateOpsPlan, planToScheduleItems } from '@/services/ops-planning';
import { toast } from '@/components/ui/Toast';
import OpsPlanCard from './parts/OpsPlanCard';
import DataReviewStats from './parts/DataReviewStats';
import DataReviewCharts from './parts/DataReviewCharts';
import DataReviewSummary from './parts/DataReviewSummary';
import { PLATFORM_LABEL, PLATFORM_COLORS } from './shared-constants';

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
  const createTicketsFor = useOpsTicketsStore((s) => s.createFor);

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
  // OP-02：计划真值在 store（loadFromDb 读回持久化数据），组件不再持有本地副本
  const opsPlan = useOnlineOpsStore((s) => s.opsPlan);
  const [planning, setPlanning] = useState(false);
  /** OP-12：应用计划防抖，避免连点重复创建整批排期 */
  const [applying, setApplying] = useState(false);

  const runPlan = async () => {
    setPlanning(true);
    try {
      const plan = await generateOpsPlan(items, review);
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

  /** 应用计划：写入排期 → 按排期生成工单（与 AiPlanModal 同一套落地链路） */
  const handleApplyPlan = useCallback(async () => {
    if (!opsPlan || applying) return;
    setApplying(true);
    try {
      const drafts = planToScheduleItems(opsPlan);
      const ids = addDraftItems(drafts);
      const scheduled = drafts.map((d, i) => ({ ...d, id: ids[i] }));

      const reasonMap = new Map<string, string>();
      for (const pp of opsPlan.platformPlans) {
        for (const t of pp.topics) if (t.reason) reasonMap.set(t.title, t.reason);
      }
      // OP-22 按日派单：只为今天到期的排期即时建单，未来排期等到期当天自动派发
      const result = await createTicketsFor(
        scheduled.filter((d) => d.date === todayStr()),
        {
          theme: opsPlan.theme,
          reasonOf: (title) => reasonMap.get(title),
        }
      );

      toast.success(
        result.created.length
          ? `已创建 ${drafts.length} 条排期，今日任务已生成 ${result.created.length} 个工单，可在「工单」中处理`
          : `已创建 ${drafts.length} 条排期，工单将在各排期当天自动生成`
      );
    } catch (e) {
      toast.error(`生成工单失败：${(e as Error).message}`);
    } finally {
      setApplying(false);
    }
  }, [opsPlan, applying, addDraftItems, createTicketsFor]);

  const handleScheduleTopic = useCallback(
    (platform: ContentPlatform, title: string) => {
      onSchedule(platform, title);
    },
    [onSchedule]
  );

  return (
    <div className="space-y-6">
      {/* 汇总卡片 / 逾期预警 / 待录入数据（视图下沉至 parts/DataReviewStats） */}
      <DataReviewStats
        metrics={metrics}
        progress={progress}
        leadRate={leadRate}
        wow={wow}
        overdue={overdue}
        week={week}
        onToggleStatus={onToggleStatus}
        onEdit={onEdit}
      />

      {/* 平台分布 + 内容排行（视图下沉至 parts/DataReviewCharts） */}
      <DataReviewCharts
        platformData={platformData}
        totalExposure={totalExposure}
        week={week}
        weekRangeLabel={`${weekDays[0].date.slice(5)} ~ ${weekDays[6].date.slice(5)}`}
        today={today}
      />

      {/* AI 周复盘（视图下沉至 parts/DataReviewSummary） */}
      <DataReviewSummary
        review={review}
        reviewing={reviewing}
        planning={planning}
        hasOpsPlan={!!opsPlan}
        configured={configured}
        publishedCount={published.length}
        runReview={() => void runReview()}
        runPlan={() => void runPlan()}
      />

      {/* 智客飞轮：AI 下周运营计划 */}
      {opsPlan && (
        <OpsPlanCard
          plan={opsPlan}
          onApply={handleApplyPlan}
          onSchedule={handleScheduleTopic}
          applying={applying}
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
