import {
  CheckCircle2,
  Calendar,
  ArrowRight,
  Store,
  MessageSquare,
} from 'lucide-react';
import type { TicketRecord, TicketStatus } from '@/store/tickets';
import { isTicketTerminal, nextTicketStatuses } from '../../../../electron/shared/ticket-flow';

interface Props {
  ticket: TicketRecord;
  onAdvance: (ticketId: string, status: TicketStatus, notes?: string) => void;
}

/** 下一步动作区：可推进状态取自状态机唯一定义，避免 UI 与主进程守卫不一致。自 TicketDetailDrawer 机械搬移 */
export default function TicketActions({ ticket, onAdvance }: Props) {
  if (isTicketTerminal(ticket.status)) return null;

  return (
    <div className="space-y-3 pt-6 border-t border-slate-100">
      <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">下一步动作</h4>

      {nextTicketStatuses(ticket.type, ticket.status).includes('InProgress') && (
        <button
          onClick={() => onAdvance(ticket.id, 'InProgress', '已确认接单并开始处理')}
          className="w-full py-3 bg-slate-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-800 transition-all"
        >
          <ArrowRight size={18} />
          确认接单/开始跟进
        </button>
      )}

      {ticket.type === 'LeadFollowUp' &&
        nextTicketStatuses(ticket.type, ticket.status).includes('ToBeAppointed') && (
          <button
            onClick={() => onAdvance(ticket.id, 'ToBeAppointed', '已完成初步沟通，等待预约')}
            className="w-full py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-blue-700 transition-all"
          >
            <Calendar size={18} />
            发起预约申请
          </button>
        )}
      {ticket.type === 'LeadFollowUp' &&
        nextTicketStatuses(ticket.type, ticket.status).includes('Appointed') && (
          <button
            onClick={() => onAdvance(ticket.id, 'Appointed', '客户已确认预约时间')}
            className="w-full py-3 bg-purple-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-purple-700 transition-all"
          >
            <Calendar size={18} />
            确认预约成功
          </button>
        )}
      {ticket.type === 'Appointment' &&
        nextTicketStatuses(ticket.type, ticket.status).includes('Arrived') && (
          <button
            onClick={() => onAdvance(ticket.id, 'Arrived', '客户已按时到店')}
            className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-indigo-700 transition-all"
          >
            <Store size={18} />
            确认客户到店
          </button>
        )}
      {ticket.status === 'Arrived' &&
        nextTicketStatuses(ticket.type, ticket.status).includes('Completed') && (
          <button
            onClick={() => onAdvance(ticket.id, 'Completed', '接待完成，转入方案设计阶段')}
            className="w-full py-3 bg-emerald-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-emerald-700 transition-all"
          >
            <CheckCircle2 size={18} />
            完成当前阶段
          </button>
        )}
      {ticket.status === 'InProgress' &&
        ticket.type !== 'LeadFollowUp' &&
        nextTicketStatuses(ticket.type, ticket.status).includes('Completed') && (
          <button
            onClick={() => {
              // Validation for Design and Measurement
              if (ticket.type === 'Design') {
                if (!ticket.designFiles?.renderingsUrl || !ticket.designFiles?.layoutUrl) {
                  alert('请先录入效果图和户型图链接才能完成工单');
                  return;
                }
              }
              if (ticket.type === 'Measurement') {
                if (!ticket.measurementData?.dimensions || !ticket.measurementData?.floorPlanUrl) {
                  alert('请先录入量尺尺寸和户型图链接才能完成工单');
                  return;
                }
              }
              onAdvance(ticket.id, 'Completed', '任务已处理完成');
            }}
            className={`w-full py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all ${
              (ticket.type === 'Design' && (!ticket.designFiles?.renderingsUrl || !ticket.designFiles?.layoutUrl)) ||
              (ticket.type === 'Measurement' && (!ticket.measurementData?.dimensions || !ticket.measurementData?.floorPlanUrl))
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            <CheckCircle2 size={18} />
            标记为已完成
          </button>
        )}
      <button className="w-full py-3 border border-slate-200 text-slate-600 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-50 transition-all">
        <MessageSquare size={18} />
        记录沟通日志
      </button>
    </div>
  );
}
