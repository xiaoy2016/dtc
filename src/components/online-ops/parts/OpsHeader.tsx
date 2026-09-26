import { Plus, Sparkles, Database, Lightbulb, Wand2, CircleDot, ListChecks } from 'lucide-react';

/** 四步工作流：编排计划 → 工单处理（创作·投放）→ 收集数据 → AI 反哺 */
const WORKFLOW_STEPS = [
  { key: 'calendar', label: '编排计划', icon: Lightbulb, hint: '填写条件 · AI 生成计划' },
  { key: 'tickets', label: '工单处理', icon: ListChecks, hint: '收单 → AI 创作 → 投放' },
  { key: 'calendar', label: '收集数据', icon: Database, hint: '效果录入' },
  { key: 'review', label: 'AI 反哺', icon: Wand2, hint: '复盘结论生成下期计划' },
] as const;

interface Props {
  currentStep: number;
  weekCount: number;
  publishedCount: number;
  plannedCount: number;
  withContentCount: number;
  todayTicketCount: number;
  onAddTask: () => void;
  onAiPlan: () => void;
}

/** 页面头部：四步工作流进度条 + 统计指标 + 操作按钮，自 online-ops/index.tsx 机械搬移 */
export default function OpsHeader({
  currentStep,
  weekCount,
  publishedCount,
  plannedCount,
  withContentCount,
  todayTicketCount,
  onAddTask,
  onAiPlan,
}: Props) {
  return (
    <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-6 text-white shadow-xl">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
        {/* 左侧标题 */}
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Sparkles size={20} className="text-blue-400" />
            </div>
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                线上运营管理
                <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-[10px] font-bold rounded border border-blue-400/30 uppercase tracking-wider">
                  智客飞轮
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">按流程走：编排计划 → 工单处理（AI 创作 · 投放）→ 收集数据 → AI 反哺下一期</p>
            </div>
          </div>

          {/* 四步工作流进度可视化 */}
          <div className="mt-4 flex items-center gap-2">
            {WORKFLOW_STEPS.map((step, idx) => {
              const isActive = idx === currentStep;
              const isDone = idx < currentStep;
              return (
                <div key={idx} className="flex items-center gap-2 flex-1">
                  <div
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all ${
                      isActive
                        ? 'bg-white/15 ring-2 ring-blue-400/50'
                        : isDone
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/5 text-slate-400'
                    }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                        isActive
                          ? 'bg-blue-500 text-white'
                          : isDone
                            ? 'bg-emerald-500 text-white'
                            : 'bg-white/10 text-slate-400'
                      }`}
                    >
                      {isDone ? (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        idx + 1
                      )}
                    </div>
                    <div className="hidden sm:block">
                      <p className={`text-xs font-bold ${isActive ? 'text-white' : ''}`}>{step.label}</p>
                    </div>
                  </div>
                  {idx < 3 && (
                    <div
                      className={`h-0.5 flex-1 rounded ${
                        idx < currentStep ? 'bg-emerald-500/50' : 'bg-white/10'
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* 统计指标 */}
          <div className="mt-4 flex flex-wrap gap-4">
            <div className="flex items-center gap-1.5 text-xs">
              <CircleDot size={12} className="text-blue-400" />
              <span className="text-slate-400">本周排期</span>
              <span className="font-bold text-white">{weekCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-400">已发布</span>
              <span className="font-bold text-emerald-400">{publishedCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-400">待发布</span>
              <span className="font-bold text-amber-400">{plannedCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-400">内容就绪</span>
              <span className="font-bold text-violet-400">{withContentCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <ListChecks size={12} className="text-amber-400" />
              <span className="text-slate-400">今日工单</span>
              <span className="font-bold text-amber-400">{todayTicketCount}</span>
            </div>
          </div>
        </div>

        {/* 右侧操作按钮 */}
        <div className="flex items-center gap-3">
          <button
            onClick={onAddTask}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-500 transition-all shadow-lg shadow-blue-500/30"
          >
            <Plus size={16} />
            添加任务
          </button>
          <button
            onClick={onAiPlan}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-violet-600 text-white rounded-xl text-sm font-bold hover:bg-violet-500 transition-all shadow-lg shadow-violet-500/30"
          >
            <Wand2 size={16} />
            AI 规划运营任务
          </button>
        </div>
      </div>
    </div>
  );
}
