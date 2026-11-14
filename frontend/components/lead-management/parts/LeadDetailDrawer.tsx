import { motion } from 'motion/react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Phone,
  XCircle,
} from 'lucide-react';
import type { LeadRecord, LeadStatus } from '../../../store/leads';
import { GradeBadge, SourceBadge, LeadStatusBadge, QualityBadge } from '../Common';
import type { LeadQualityReviewInput } from '../../../../client/shared/contract';
import { formatCurrency } from '@/lib/utils';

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
