import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import type { LeadRecord, LeadStatus } from '../../../store/leads';
import { GradeBadge, SourceBadge, LeadStatusBadge, QualityBadge } from '../Common';
import type {
  CollectTraceResult,
  LeadQualityReviewInput,
  FollowUpStrategy,
} from '../../../../client/shared/contract';
import { bridge } from '@/lib/bridge';
import { formatCurrency } from '@/lib/utils';

/** 意向等级中文标签与徽章配色（与 grade A/B/C 正交，仅语义展示） */
const INTENT_LABEL: Record<FollowUpStrategy['intentLevel'], string> = {
  high: '高意向', medium: '中意向', low: '低意向',
};
const INTENT_CLASS: Record<FollowUpStrategy['intentLevel'], string> = {
  high: 'bg-rose-50 text-rose-600 border-rose-100',
  medium: 'bg-amber-50 text-amber-600 border-amber-100',
  low: 'bg-slate-50 text-slate-500 border-slate-100',
};

/**
 * v17.6 跟进策略卡：WorkBuddy 采集分析时一并提交的结构化剧本。
 * 空策略显示空态；紧凑版用于来源溯源列表项展开。
 */
function StrategyCard({ strategy, compact = false }: { strategy: FollowUpStrategy | null; compact?: boolean }) {
  if (!strategy) {
    return (
      <div className="text-[10px] text-slate-400 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
        暂无跟进策略（手工录入或采集时未生成）
      </div>
    );
  }
  const level = strategy.intentLevel;
  return (
    <div className={`rounded-xl border border-slate-100 bg-white ${compact ? 'p-2.5' : 'p-4'} space-y-3`}>
      {!compact && (
        <div className="flex items-center gap-2">
          <Sparkles size={14} className="text-violet-500" />
          <span className="text-xs font-bold text-slate-700">跟进策略</span>
          <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 text-[9px] font-bold border border-violet-100">
            WorkBuddy 生成
          </span>
          {strategy.generatedAt && (
            <span className="ml-auto text-[9px] text-slate-400">{strategy.generatedAt.slice(0, 10)}</span>
          )}
        </div>
      )}

      {/* 意向研判指标 */}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-slate-50 rounded-lg px-2.5 py-2">
          <div className="text-[9px] text-slate-400 mb-0.5">意向等级</div>
          <div className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-bold ${INTENT_CLASS[level]}`}>
            {INTENT_LABEL[level]}
          </div>
        </div>
        <div className="bg-slate-50 rounded-lg px-2.5 py-2">
          <div className="text-[9px] text-slate-400 mb-0.5">意向分</div>
          <div className="text-sm font-bold text-slate-800">{strategy.intentScore}</div>
        </div>
        <div className="bg-slate-50 rounded-lg px-2.5 py-2">
          <div className="text-[9px] text-slate-400 mb-0.5">建议渠道</div>
          <div className="text-[10px] font-bold text-slate-700 truncate" title={strategy.channels.join(' → ')}>
            {strategy.channels.join(' → ') || '—'}
          </div>
        </div>
      </div>

      {/* 研判依据 */}
      {strategy.rationale && (
        <div>
          <div className="text-[9px] font-bold text-slate-400 mb-1">研判依据</div>
          <p className="text-[11px] text-slate-600 leading-relaxed bg-slate-50 rounded-lg px-2.5 py-2">
            {strategy.rationale}
          </p>
        </div>
      )}

      {/* 分阶段节奏 */}
      {strategy.steps?.length > 0 && (
        <div>
          <div className="text-[9px] font-bold text-slate-400 mb-1.5">分阶段跟进节奏</div>
          <div className="space-y-1.5">
            {strategy.steps.map((step, i) => (
              <div key={i} className="flex gap-2 rounded-lg border border-slate-100 px-2.5 py-2">
                <span className="text-[9px] text-blue-600 font-bold whitespace-nowrap pt-0.5">{step.at}</span>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-slate-700">
                    {step.action}
                    {step.channel && <span className="ml-1.5 text-[9px] font-normal text-slate-400">· {step.channel}</span>}
                  </div>
                  {step.script && <div className="text-[10px] text-slate-500 leading-relaxed mt-0.5">{step.script}</div>}
                  {step.goal && (
                    <div className="text-[9px] text-emerald-600 mt-0.5 flex items-center gap-1">
                      <Target size={10} /> 目标：{step.goal}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 首触切入点 + 下次动作 */}
      {(strategy.entryHook || strategy.nextAction) && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[9px] font-bold text-slate-400 mb-1">破冰切入点</div>
            <p className="text-[10px] text-slate-600 leading-relaxed">{strategy.entryHook || '—'}</p>
          </div>
          <div>
            <div className="text-[9px] font-bold text-slate-400 mb-1">下次动作</div>
            <p className="text-[10px] text-blue-600 font-medium leading-relaxed">
              {strategy.nextAction || '—'}
              {strategy.nextAt && <span className="block text-emerald-600">{strategy.nextAt}</span>}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

interface Props {
  lead: LeadRecord;
  onClose: () => void;
  onOpenFollowUp: () => void;
  onOpenAppointment: () => void;
  onUpdateStatus: (status: LeadStatus) => void;
  onConvertToContract: () => void;
  /** FR-E8.2 人工复核：动作写 reviewHistory 并更新质量标签（主进程保证不覆盖原则） */
  onReviewQuality: (action: LeadQualityReviewInput['action']) => void;
}

export default function LeadDetailDrawer({
  lead,
  onClose,
  onOpenFollowUp,
  onOpenAppointment,
  onUpdateStatus,
  onConvertToContract,
  onReviewQuality,
}: Props) {
  const statusActions: { status: LeadStatus; label: string; icon: typeof Clock; color: string }[] = [
    { status: 'Following', label: '标记跟进中', icon: Clock, color: 'amber' },
    { status: 'Invalid', label: '标记为无效', icon: XCircle, color: 'slate' },
    { status: 'Valid', label: '标记为有效', icon: CheckCircle2, color: 'indigo' },
  ];

  // 来源溯源（zhike_trace 同源）：线索 → 采集任务 → 规则版本 → 审计事件
  const [trace, setTrace] = useState<CollectTraceResult | null>(null);
  // v17.6：溯源列表项内点击展开对应评论线索的跟进策略
  const [expandedStrategyId, setExpandedStrategyId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setTrace(null);
    bridge.collect
      .trace({ leadId: lead.id })
      .then((r) => { if (alive && r.found) setTrace(r); })
      .catch(() => { /* 浏览器模式等无库环境静默 */ });
    return () => { alive = false; };
  }, [lead.id]);

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40"
      />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed right-0 top-0 h-full w-[450px] bg-white shadow-2xl z-50 overflow-y-auto"
      >
        <div className="p-8">
          <div className="flex justify-between items-start mb-8">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <SourceBadge source={lead.source} />
                <GradeBadge grade={lead.grade} />
              </div>
              <h3 className="text-2xl font-bold text-slate-900">{lead.name}</h3>
              <p className="text-sm text-slate-500 font-mono mt-1">{lead.phone}</p>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-100 rounded-full transition-colors"
            >
              <MoreHorizontal className="rotate-90" />
            </button>
          </div>

          <div className="space-y-8">
            {/* Quick Actions */}
            <div className="flex gap-3">
              <button
                onClick={onOpenFollowUp}
                className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-blue-700 transition-all"
              >
                <MessageSquare size={18} />
                录入跟进
              </button>
              <button
                onClick={onOpenAppointment}
                className="flex-1 py-2.5 bg-purple-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-purple-700 transition-all"
              >
                <Calendar size={18} />
                确认预约
              </button>
              <button className="px-4 py-2.5 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 transition-all">
                <Phone size={18} />
              </button>
            </div>

            {/* Convert to Contract */}
            {lead.status !== 'Converted' && (
              <button
                onClick={onConvertToContract}
                className="w-full py-2.5 bg-violet-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-violet-700 transition-all"
              >
                <FileText size={18} />
                转化为合同（成交）
              </button>
            )}

            {/* Status Marking */}
            <div>
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">状态标记</h4>
              <div className="flex flex-wrap gap-2">
                {statusActions.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.status}
                      onClick={() => onUpdateStatus(item.status)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all border ${
                        lead.status === item.status
                          ? `bg-${item.color}-50 text-${item.color}-600 border-${item.color}-200`
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Icon size={14} />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quality Review (FR-E8)：质量标签与评估留痕，复核只追加不覆盖 */}
            <div>
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">线索质量（复核）</h4>
              <div className="flex items-center gap-2 mb-3">
                <QualityBadge label={lead.quality?.label ?? 'pending'} />
                {lead.quality?.latest && (
                  <span className="text-[10px] text-slate-400">
                    最近评估 {lead.quality.latest.total} 分（{lead.quality.latest.judgeSource === 'ai' ? 'AI' : '规则'} · {lead.quality.latest.ruleVersion}）
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2 mb-3">
                {(
                  [
                    ['verify', '验证有效'],
                    ['markInvalidContact', '无效联系方式'],
                    ['markDuplicate', '重复线索'],
                    ['exclude', '排除'],
                    ['markPending', '重置待验证'],
                  ] as Array<[LeadQualityReviewInput['action'], string]>
                ).map(([action, label]) => (
                  <button
                    key={action}
                    onClick={() => onReviewQuality(action)}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition-all"
                  >
                    {label}
                  </button>
                ))}
              </div>
              {lead.quality?.reviewHistory?.length ? (
                <div className="space-y-2">
                  {lead.quality.reviewHistory.slice(-3).reverse().map((r, i) => (
                    <div key={i} className="text-[10px] text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                      {r.at.slice(0, 10)} · {r.by} · {r.action}
                      {r.note ? ` · ${r.note}` : ''}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {/* 来源溯源：这条线索怎么来的（WorkBuddy 分析采集内容写入，DTC 采集+存储留痕） */}
            <div>
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1">
                <Link2 size={12} />
                来源溯源
              </h4>
              {!trace ? (
                <div className="text-[10px] text-slate-400 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                  暂无采集溯源（手工录入或历史线索）
                </div>
              ) : (
                <div className="space-y-2">
                  {trace.commentLeads.length > 0 && (
                    <div className="space-y-1.5">
                      {trace.commentLeads.map((cl) => (
                        <div key={cl.id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <div className="flex items-center gap-2 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-bold text-slate-600">
                              {cl.platform}
                            </span>
                            <span className="text-slate-600 font-bold">{cl.authorName || '匿名'}</span>
                            <span className="ml-auto text-slate-400">
                              意向分 {cl.intentScore} · {cl.stage}
                            </span>
                            {cl.followUpStrategy && (
                              <button
                                onClick={() => setExpandedStrategyId(expandedStrategyId === cl.id ? null : cl.id)}
                                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 border border-violet-100 font-bold hover:bg-violet-100"
                                title="查看该评论线索的跟进策略"
                              >
                                {expandedStrategyId === cl.id ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                                策略
                              </button>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-600 mt-1 line-clamp-2">{cl.commentText}</p>
                          {cl.contentRef && (
                            <p className="text-[10px] text-slate-400 truncate mt-1" title={cl.contentRef}>
                              来源：{cl.contentRef}
                            </p>
                          )}
                          {expandedStrategyId === cl.id && cl.followUpStrategy && (
                            <div className="mt-2">
                              <StrategyCard strategy={cl.followUpStrategy} compact />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {trace.chains.map((chain) => (
                    <div key={chain.task.id} className="rounded-lg border border-slate-100 bg-white px-3 py-2 text-[10px] text-slate-500">
                      <span className="font-bold text-slate-600">采集链</span>
                      {' · '}
                      {chain.rule ? `${chain.rule.name} v${chain.rule.version}` : chain.task.ruleId}
                      {' · '}
                      任务 {chain.task.status}（{chain.task.done}/{chain.task.total}）
                      {' · '}
                      入库 {chain.datasetCount} 条
                    </div>
                  ))}
                  {trace.audit.length > 0 && (
                    <div className="rounded-lg border border-slate-100 bg-white px-3 py-2">
                      {trace.audit.slice(-3).reverse().map((a) => (
                        <div key={a.id} className="text-[10px] text-slate-500 flex items-start gap-1.5">
                          <span className="font-mono text-slate-400 shrink-0">{a.at.slice(5, 16).replace('T', ' ')}</span>
                          <span className="px-1 rounded bg-slate-100 font-bold text-slate-600 shrink-0">{a.event}</span>
                          <span className="truncate" title={a.detail}>{a.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* v17.6 跟进策略：WorkBuddy 采集分析时一并提交，点击线索即可查看 */}
            <div>
              <StrategyCard strategy={lead.followUpStrategy ?? null} />
            </div>

            {/* Info Grid */}
            <div className="grid grid-cols-2 gap-6 bg-slate-50 p-6 rounded-2xl border border-slate-100">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">线索状态</label>
                <div className="flex items-center gap-2">
                  <LeadStatusBadge status={lead.status} />
                  {lead.isCustomerCreated && (
                    <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded text-[10px] font-bold">
                      已建档
                    </span>
                  )}
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">跟进次数</label>
                <p className="text-sm font-bold text-slate-900">{lead.followUpCount} 次</p>
              </div>
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">装修需求</label>
                <p className="text-sm text-slate-700">{lead.demand}</p>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预算范围</label>
                <p className="text-sm font-bold text-slate-900">{formatCurrency(lead.budget)}</p>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">下次跟进</label>
                <p className="text-sm font-bold text-blue-600">{lead.nextFollowUp}</p>
              </div>
            </div>

            {/* Follow-up History */}
            <div>
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                <Clock size={16} />
                跟进历史记录
              </h4>
              <div className="space-y-6">
                {lead.followUpHistory.length > 0 ? (
                  lead.followUpHistory.map((h, i) => (
                    <div key={i} className="flex gap-4 relative">
                      {i !== lead.followUpHistory.length - 1 && (
                        <div className="absolute left-2 top-6 w-0.5 h-full bg-slate-100" />
                      )}
                      <div className="w-4 h-4 rounded-full bg-blue-100 mt-1 shrink-0 flex items-center justify-center">
                        <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-slate-900">{h.user}</span>
                          <span className="text-[10px] text-slate-400">{h.date}</span>
                        </div>
                        <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100">
                          {h.content}
                        </p>
                        {h.nextFollowUp && (
                          <div className="mt-2 flex items-center gap-1 text-[10px] text-blue-500 font-medium">
                            <Calendar size={12} />
                            预约下次跟进：{h.nextFollowUp}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 border-2 border-dashed border-slate-100 rounded-2xl">
                    <p className="text-xs text-slate-400">暂无跟进记录</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </>
  );
}
