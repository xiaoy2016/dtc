import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { X, Loader2, Wand2, AlertCircle, RotateCw, Sparkles } from 'lucide-react';
import type { ContentPlatform, OpsPlan, ScheduleItem, CalendarViewMode } from '../../../types';
import { useOnlineOpsStore } from '@/store/online-ops';
import { useOpsTicketsStore } from '@/store/ops-tickets';
import { useSettingsStore } from '@/store/settings';
import { generateOpsReview } from '@/services/ops-analysis';
import { generateOpsPlan, planToScheduleItems, type PlanConditions } from '@/services/ops-planning';
import { toast } from '@/components/ui/Toast';
import OpsPlanCard from './OpsPlanCard';
import { Skeleton } from '@/components/ui/primitives';

type Stage = 'form' | 'reviewing' | 'planning' | 'done' | 'error';

const SPAN_LABEL: Record<CalendarViewMode, string> = {
  day: '单日规划',
  week: '一周规划',
  month: '整月规划',
};

interface AiPlanModalProps {
  open: boolean;
  items: ScheduleItem[];
  /** 规划起始日（以今天为起点），YYYY-MM-DD */
  planStart: string;
  /** 规划跨度（日历当前视图：日 / 周 / 月），按跨度填满规划 */
  planSpan: CalendarViewMode;
  onClose: () => void;
  /** 单条选题直接进入排期（关闭本弹窗后打开排期表单） */
  onSchedule: (platform: ContentPlatform, title: string) => void;
}

/**
 * AI 规划运营任务弹窗 —— 自适应飞轮入口。
 * - 第一步填写本次运营条件（主推产品 / 客群画像 / 活动节点，仅本次规划生效）
 * - 以今天为起点，按日历当前视图维度（日 / 周 / 月）填满规划
 * - 已有带指标的数据：先 AI 复盘效果，再数据驱动生成计划
 * - 无数据（冷启动）：自动规划阶段性运营目标并生成首期内容计划
 */
export default function AiPlanModal({ open, items, planStart, planSpan, onClose, onSchedule }: AiPlanModalProps) {
  const addDraftItems = useOnlineOpsStore((s) => s.addDraftItems);
  const setOpsPlan = useOnlineOpsStore((s) => s.setOpsPlan);
  const createTicketsFor = useOpsTicketsStore((s) => s.createFor);
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));
  const industry = useSettingsStore((s) => s.settings.industry);

  const [stage, setStage] = useState<Stage>('form');
  const [plan, setPlan] = useState<OpsPlan | null>(null);
  const [error, setError] = useState('');
  /** 本次规划的业务条件（仅规划时填写，不落库） */
  const [conditions, setConditions] = useState<PlanConditions>({});
  /** 正在写入排期并生成工单 */
  const [applying, setApplying] = useState(false);
  /** 是否存在可分析的效果数据（已发布且录入过指标） */
  const hasMetrics =
    items.filter(
      (i) =>
        i.status === 'Published' &&
        ((i.exposure ?? 0) > 0 || (i.clicks ?? 0) > 0 || (i.leadsCaptured ?? 0) > 0)
    ).length > 0;

  const runPlanning = useCallback(
    async (cond: PlanConditions) => {
      setPlan(null);
      setError('');
      try {
        let review = null;
        if (hasMetrics) {
          setStage('reviewing');
          review = await generateOpsReview(items);
        }
        setStage('planning');
        const result = await generateOpsPlan(items, review, { planStart, planSpan, conditions: cond });
        setPlan(result);
        setOpsPlan(result);
        setStage('done');
      } catch (e) {
        setError((e as Error).message || 'AI 规划失败');
        setStage('error');
      }
    },
    [hasMetrics, items, planStart, planSpan, setOpsPlan]
  );

  useEffect(() => {
    if (open) {
      // 每次打开都回到条件填写步，条件仅本次规划生效
      setStage('form');
      setPlan(null);
      setError('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /**
   * 应用计划：写入排期 → 按排期生成运营待办工单
   * 工单到期日即排期日期，今日到期的会在消息中心与系统通知中提醒。
   */
  const handleApply = async () => {
    if (!plan || applying) return;
    setApplying(true);
    try {
      const drafts = planToScheduleItems(plan);
      const ids = addDraftItems(drafts);
      const scheduled = drafts.map((d, i) => ({ ...d, id: ids[i] }));

      const reasonMap = new Map<string, string>();
      for (const pp of plan.platformPlans) {
        for (const t of pp.topics) if (t.reason) reasonMap.set(t.title, t.reason);
      }

      // OP-22 按日派单：只为今天到期的排期即时建单，未来排期等到期当天自动派发
      const result = await createTicketsFor(
        scheduled.filter((d) => d.date === planStart),
        {
          theme: plan.theme,
          reasonOf: (title) => reasonMap.get(title),
        }
      );

      toast.success(
        result.created.length
          ? `已创建 ${drafts.length} 条排期，今日任务已生成 ${result.created.length} 个工单`
          : `已创建 ${drafts.length} 条排期，工单将在各排期当天自动生成`
      );
      onClose();
    } catch (e) {
      toast.error(`生成工单失败：${(e as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  const stageText =
    stage === 'reviewing'
      ? '正在复盘运营数据，分析各平台内容表现…'
      : stage === 'planning'
        ? hasMetrics
          ? '复盘完成，正在基于数据生成本期运营计划…'
          : '暂无运营数据，AI 正在规划运营目标与首期内容计划…'
        : '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* 头部 */}
        <div className="shrink-0 px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-violet-50/60 to-transparent flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-100 flex items-center justify-center text-violet-600">
              <Wand2 size={18} />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">AI 规划运营任务</h3>
              <p className="text-[11px] text-slate-500">
                高级自媒体运营专家 · {industry || '未设置行业'} · {SPAN_LABEL[planSpan]}（{planStart} 起）
                {hasMetrics ? ' · 数据驱动' : ' · 冷启动'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto p-6">
          {!configured && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 border border-amber-100">
              <AlertCircle size={16} className="text-amber-500 shrink-0 mt-0.5" />
              <p className="text-xs text-amber-700">
                尚未配置 AI 模型，请先在「设置」中配置（如 DeepSeek）后再使用 AI 规划
              </p>
            </div>
          )}

          {configured && stage === 'form' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-xl bg-violet-50/60 border border-violet-100">
                <Sparkles size={16} className="text-violet-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-violet-700">填写本期运营条件，AI 将围绕条件做规划</p>
                  <p className="text-[11px] text-violet-500/80 mt-0.5">
                    条件仅用于本次规划，不会保存；留空的项按行业通用打法与数据规律处理
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">主推产品 / 服务</label>
                  <input
                    type="text"
                    value={conditions.mainProducts ?? ''}
                    onChange={(e) => setConditions((c) => ({ ...c, mainProducts: e.target.value }))}
                    placeholder="如：全屋定制套餐、通体大理石瓷砖"
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">目标客群画像</label>
                  <input
                    type="text"
                    value={conditions.audience ?? ''}
                    onChange={(e) => setConditions((c) => ({ ...c, audience: e.target.value }))}
                    placeholder="如：25-40 岁新房装修人群，注重性价比与环保"
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">活动节点 / 促销</label>
                  <input
                    type="text"
                    value={conditions.promotions ?? ''}
                    onChange={(e) => setConditions((c) => ({ ...c, promotions: e.target.value }))}
                    placeholder="如：国庆大促 10.1-10.7、门店周年庆抽奖"
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
                  />
                </div>
              </div>

              <button
                onClick={() => void runPlanning(conditions)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 transition-colors shadow-lg shadow-violet-500/20"
              >
                <Wand2 size={16} />
                开始规划（{SPAN_LABEL[planSpan]} · {planStart} 起）
              </button>
            </div>
          )}

          {configured && (stage === 'reviewing' || stage === 'planning') && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-4 rounded-xl bg-violet-50/60 border border-violet-100">
                <Loader2 size={16} className="text-violet-500 animate-spin shrink-0" />
                <p className="text-xs font-medium text-violet-700">{stageText}</p>
              </div>
              <div className="space-y-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            </div>
          )}

          {configured && stage === 'error' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-xl bg-rose-50 border border-rose-100">
                <AlertCircle size={16} className="text-rose-500 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="text-xs font-bold text-rose-700">AI 规划失败</p>
                  <p className="text-[11px] text-rose-600 mt-1">{error}</p>
                </div>
              </div>
              <button
                onClick={() => void runPlanning(conditions)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 transition-colors"
              >
                <RotateCw size={14} />
                重新生成
              </button>
            </div>
          )}

          {configured && stage === 'done' && plan && (
            <OpsPlanCard
              plan={plan}
              onApply={() => void handleApply()}
              onSchedule={onSchedule}
              embedded
              applying={applying}
            />
          )}
        </div>
      </motion.div>
    </div>
  );
}
