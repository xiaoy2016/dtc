import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { MoreHorizontal, CheckCircle2, Calendar, MapPin } from 'lucide-react';
import type { TicketRecord, TicketStatus, TicketPatchInput } from '@/store/tickets';
import { ticketTypeLabel, ticketStatusLabel } from '@/lib/labels';
import {
  ReceptionSection,
  DesignSection,
  MeasurementSection,
} from './TicketTypeSections';
import TicketCompletionSummary from './TicketCompletionSummary';
import TicketActions from './TicketActions';
import TicketHistory from './TicketHistory';

interface Props {
  ticket: TicketRecord;
  staffMembers: { name: string; role: string }[];
  onClose: () => void;
  onAssign: (ticketId: string, assignee: string) => void;
  onUpdate: (ticketId: string, data: TicketPatchInput) => void;
  onAdvance: (ticketId: string, status: TicketStatus, notes?: string) => void;
}

/**
 * 工单详情抽屉（服务追踪）。
 * 状态/类型标签取自 labels 唯一来源；动作回调由父组件注入（单一真值在 tickets store）。
 * 职责区已拆分：TicketTypeSections / TicketCompletionSummary / TicketActions / TicketHistory。
 */
const TicketDetailDrawer: React.FC<Props> = ({
  ticket,
  staffMembers,
  onClose,
  onAssign,
  onUpdate,
  onAdvance,
}) => (
  <AnimatePresence mode="wait">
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
      className="fixed right-0 top-0 h-full w-[500px] bg-white shadow-2xl z-50 overflow-y-auto"
    >
      <div className="p-8">
        <div className="flex justify-between items-start mb-8">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-mono text-slate-400">{ticket.id}</span>
              <span className="px-2 py-0.5 bg-blue-50 text-blue-600 text-[10px] font-bold rounded uppercase">
                {ticketTypeLabel(ticket.type)}
              </span>
            </div>
            <h3 className="text-2xl font-bold text-slate-900">{ticket.customerName}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-100 rounded-full transition-colors"
          >
            <MoreHorizontal className="rotate-90" />
          </button>
        </div>

        <div className="space-y-8">
          {/* Status Progress */}
          <div className="bg-slate-50 rounded-2xl p-6">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">业务流转状态</h4>
            <div className="flex items-center justify-between relative">
              <div className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-0.5 bg-slate-200 -z-10" />
              {['Pending', 'InProgress', 'Completed'].map((s, i) => (
                <div key={s} className="flex flex-col items-center gap-2 bg-slate-50 px-2">
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center border-2 ${
                    ticket.status === s ? 'bg-blue-600 border-blue-600 text-white' :
                    i < ['Pending', 'InProgress', 'Completed'].indexOf(ticket.status) ? 'bg-emerald-500 border-emerald-500 text-white' :
                    'bg-white border-slate-200 text-slate-300'
                  }`}>
                    {i < ['Pending', 'InProgress', 'Completed'].indexOf(ticket.status) ? <CheckCircle2 size={14} /> : <span className="text-[10px] font-bold">{i + 1}</span>}
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{ticketStatusLabel(s)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Details */}
          <div className="grid grid-cols-2 gap-6">
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">联系电话</label>
              <p className="text-sm font-bold text-slate-900">{ticket.customerPhone}</p>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">责任人</label>
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold text-slate-900">{ticket.assignedTo}</p>
                {(ticket.type === 'Design' || ticket.type === 'Measurement') && (
                  <select
                    className="text-[10px] border border-slate-200 rounded px-1 py-0.5 bg-white outline-none focus:ring-1 focus:ring-blue-500"
                    onChange={(e) => onAssign(ticket.id, e.target.value)}
                    value={ticket.assignedTo}
                  >
                    {staffMembers.filter(s => s.role === 'Designer').map(s => (
                      <option key={s.name} value={s.name}>{s.name}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            {ticket.appointmentTime && (
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约时间</label>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Calendar size={16} className="text-blue-600" />
                  {ticket.appointmentTime}
                </div>
              </div>
            )}
            {ticket.appointmentLocation && (
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约地点</label>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <MapPin size={16} className="text-blue-600" />
                  {ticket.appointmentLocation}
                </div>
              </div>
            )}
            {ticket.type === 'Reception' && <ReceptionSection ticket={ticket} onUpdate={onUpdate} />}
            {ticket.type === 'Design' && <DesignSection ticket={ticket} onUpdate={onUpdate} />}
            {ticket.type === 'Measurement' && <MeasurementSection ticket={ticket} onUpdate={onUpdate} />}
            {ticket.status === 'Completed' && <TicketCompletionSummary ticket={ticket} />}
          </div>

          {/* Actions —— 可推进的状态取自状态机唯一定义，避免 UI 与主进程守卫不一致 */}
          <TicketActions ticket={ticket} onAdvance={onAdvance} />

          {/* History */}
          <TicketHistory ticket={ticket} />
        </div>
      </div>
    </motion.div>
  </AnimatePresence>
);

export default TicketDetailDrawer;
