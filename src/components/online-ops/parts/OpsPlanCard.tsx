import { motion } from 'motion/react';
import { Sparkles, CheckCircle2, CalendarPlus, Target, Loader2, ListChecks } from 'lucide-react';
import type { OpsPlan } from '../../../types';
import { PlatformIcon } from '../Common';
import { PLATFORM_LABEL, CATEGORY_COLORS } from '../shared-constants';

interface OpsPlanCardProps {
  plan: OpsPlan;
  onApply: () => void;
  onSchedule: (platform: OpsPlan['platformPlans'][0]['platform'], title: string) => void;
  /** 嵌入弹窗模式：去掉外层卡片边框 */
  embedded?: boolean;
  /** 正在写入排期并生成工单 */
  applying?: boolean;
}

export default function OpsPlanCard({ plan, onApply, onSchedule, embedded, applying }: OpsPlanCardProps) {
  const totalTopics = plan.platformPlans.reduce((n, p) => n + p.topics.length, 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={
        embedded
          ? 'rounded-2xl overflow-hidden'
          : 'bg-white rounded-2xl border border-violet-200 shadow-sm overflow-hidden'
      }
    >
      <div className={`p-6 border-b border-violet-50 bg-gradient-to-r from-violet-50/50 to-transparent flex items-center justify-between ${embedded ? '' : 'flex-wrap gap-3'}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-100 flex items-center justify-center text-violet-600">
            <Sparkles size={20} />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              AI 运营计划
              {plan.basedOnReview ? (
                <span className="px-1.5 py-0.5 bg-violet-100 text-violet-600 text-[9px] font-bold rounded">
                  数据驱动
                </span>
              ) : (
                <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 text-[9px] font-bold rounded">
                  冷启动规划
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500">
              主题：{plan.theme} · 共 {totalTopics} 条内容选题
            </p>
          </div>
        </div>
        <button
          onClick={onApply}
          disabled={applying}
          className="inline-flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-bold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
        >
          {applying ? <Loader2 size={14} className="animate-spin" /> : <CalendarPlus size={14} />}
          {applying ? '正在生成工单…' : '写入日历并生成工单'}
        </button>
      </div>

      <div className="p-6 space-y-4">
        {plan.goals && plan.goals.length > 0 && (
          <div className="rounded-xl bg-blue-50/60 border border-blue-100 px-4 py-3">
            <p className="text-xs font-bold text-blue-700 mb-2 flex items-center gap-1.5">
              <Target size={13} />
              本期运营目标
            </p>
            <div className="flex flex-wrap gap-2">
              {plan.goals.map((g, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white text-[11px] font-medium text-blue-700 rounded-lg border border-blue-100"
                >
                  <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                    {i + 1}
                  </span>
                  {g}
                </span>
              ))}
            </div>
          </div>
        )}

        {plan.themeDescription && (
          <p className="text-sm text-slate-600 bg-slate-50 rounded-xl px-4 py-3">
            {plan.themeDescription}
          </p>
        )}

        {plan.platformPlans.map((pp) => (
          <div key={pp.platform} className="space-y-2">
            <div className="flex items-center gap-2">
              <PlatformIcon platform={pp.platform} />
              <span className="text-sm font-bold text-slate-900">
                {PLATFORM_LABEL[pp.platform]}
              </span>
              <span className="text-xs text-slate-400">
                目标 {pp.weeklyTarget} 条
              </span>
            </div>
            <div className="space-y-1.5 ml-10">
              {pp.topics.map((topic, i) => (
                <div
                  key={i}
                  className="flex items-start gap-3 p-2.5 rounded-xl bg-slate-50/50 border border-slate-100 hover:border-violet-200 transition-colors group"
                >
                  <span className={`shrink-0 px-1.5 py-0.5 text-[9px] font-bold rounded border ${
                    CATEGORY_COLORS[topic.category] ?? 'bg-slate-50 text-slate-500 border-slate-100'
                  }`}>
                    {topic.category}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-800">{topic.title}</p>
                    {topic.reason && (
                      <p className="text-[11px] text-slate-500 mt-0.5">{topic.reason}</p>
                    )}
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      建议时间 {topic.suggestedTime}
                    </p>
                  </div>
                  <button
                    onClick={() => onSchedule(pp.platform, topic.title)}
                    className="shrink-0 opacity-0 group-hover:opacity-100 text-[10px] font-bold text-violet-600 hover:text-violet-700 bg-white px-2 py-1 rounded-lg border border-violet-100 transition-all"
                  >
                    排期
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}

        <div className="flex items-center gap-2 pt-2 text-[11px] text-slate-400">
          <ListChecks size={12} className="text-violet-500" />
          一键写入：选题进入运营日历，并生成待办工单（今日到期工单会推送消息提醒）
        </div>
      </div>
    </motion.div>
  );
}
