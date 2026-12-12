import React, { useState, useEffect } from 'react';
import {
  ClipboardList,
  UserPlus,
  Calendar,
  Store,
  Ruler,
  Palette,
  CheckCircle2,
  MoreHorizontal,
  ArrowRight,
  Plus,
  History,
  MessageSquare,
  Clock,
  MapPin,
  FileText,
  Loader2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useTicketsStore, type TicketRecord, type TicketType, type TicketStatus } from '@/store/tickets';
import { isTicketTerminal } from '../../../client/shared/ticket/ticket-flow';
import type { TicketPatchInput } from '@/store/tickets';
import { toast } from '@/components/ui/Toast';
import { bridge } from '@/lib/bridge';
import { ticketTypeLabel, ticketStatusLabel } from '@/lib/labels';
import TicketDetailDrawer from './parts/TicketDetailDrawer';
import CreateTicketModal from './parts/CreateTicketModal';

const ServiceTracking: React.FC = () => {
  const tickets = useTicketsStore((s) => s.items);
  const loaded = useTicketsStore((s) => s.loaded);
  const loading = useTicketsStore((s) => s.loading);
  const load = useTicketsStore((s) => s.load);
  const updateTicketRow = useTicketsStore((s) => s.update);
  const insertTicketRow = useTicketsStore((s) => s.insert);
  const advanceTicketRow = useTicketsStore((s) => s.advance);
  const reload = useTicketsStore((s) => s.reload);

  useEffect(() => {
    if (!loaded) {
      void load();
    }
  }, [loaded, load]);

  const [selectedTicket, setSelectedTicket] = useState<TicketRecord | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');

  const columns = [
    { id: 'Appointment', title: '已预约', icon: Calendar, color: 'text-purple-600', bg: 'bg-purple-50' },
    { id: 'Reception', title: '到店接待', icon: Store, color: 'text-amber-600', bg: 'bg-amber-50' },
    { id: 'Design', title: '方案/量尺', icon: Palette, color: 'text-indigo-600', bg: 'bg-indigo-50' },
    { id: 'RequirementConfirmation', title: '需求确认', icon: FileText, color: 'text-cyan-600', bg: 'bg-cyan-50' },
    { id: 'Completed', title: '已完成', icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-emerald-50' }
  ];

  const getTicketsByColumn = (columnId: string) => {
    if (columnId === 'Completed') {
      return tickets.filter(t => t.status === 'Completed');
    }
    if (columnId === 'Design') {
      return tickets.filter(t => (t.type === 'Design' || t.type === 'Measurement') && t.status !== 'Completed');
    }
    if (columnId === 'RequirementConfirmation') {
      return tickets.filter(t => t.type === 'RequirementConfirmation' && t.status !== 'Completed');
    }
    return tickets.filter(t => t.type === columnId && t.status !== 'Completed');
  };

  // 本机单用户自用：工单负责人只有「我」，不引入多角色指派
  const staffMembers = [{ name: '我', role: 'Owner' }];

  const handleAssign = async (ticketId: string, assignee: string) => {
    const current = tickets.find((t) => t.id === ticketId);
    if (!current) return;
    const newHistory = [
      ...current.statusHistory,
      { status: current.status, updatedAt: new Date().toISOString(), updatedBy: '我', notes: `负责人设为 ${assignee}` },
    ];
    try {
      await updateTicketRow(ticketId, { assignedTo: assignee, statusHistory: newHistory });
      toast.success('已更新负责人');
    } catch (e) {
      toast.error(`操作失败：${(e as Error).message}`);
    }
  };

  const updateTicketData = async (ticketId: string, data: TicketPatchInput) => {
    try {
      await updateTicketRow(ticketId, data);
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  const handleStatusUpdate = async (
    ticketId: string,
    newStatus: TicketStatus,
    notes?: string
  ) => {
    try {
      const result = await advanceTicketRow(ticketId, newStatus, '当前用户', notes);
      toast.success(`状态更新为「${newStatus === 'Completed' ? '已完成' : newStatus}」`);
      if (result.nextTicket) {
        toast.info(`已自动生成后续工单：${result.nextTicket.type} #${result.nextTicket.id}`);
      }
      // LTC 转化完整化：需求确认完成 → 自动生成合同草稿（幂等：已有合同只提示不重复建）
      if (result.ticket.type === 'RequirementConfirmation' && newStatus === 'Completed') {
        const leadId = result.ticket.leadId;
        if (!leadId) {
          toast.info('需求确认完成，可前往线索管理将该线索标记为已成交');
        } else {
          const existing = await bridge.contract.list({ leadId });
          if (existing.length === 0) {
            await bridge.contract.insert({
              leadId,
              customerName: result.ticket.customerName,
              status: 'Quoted',
            });
            toast.success('需求确认完成，已自动生成合同草稿，可前往 LTC 转化查看');
          } else {
            toast.info('需求确认完成，该客户已有合同，可前往 LTC 转化查看');
          }
        }
      }
      if (selectedTicket?.id === ticketId) {
        setSelectedTicket(result.ticket);
      }
    } catch (e) {
      toast.error(`操作失败：${(e as Error).message}`);
    }
  };

  const [newTicket, setNewTicket] = useState<{
    type: TicketType;
    customerName: string;
    customerPhone: string;
    assignedTo: string;
  }>({
    type: 'Appointment',
    customerName: '',
    customerPhone: '',
    assignedTo: '',
  });

  const handleCreateTicket = async () => {
    if (!newTicket.customerName.trim() || !newTicket.assignedTo.trim()) {
      toast.error('请填写客户姓名和责任人');
      return;
    }
    try {
      await insertTicketRow({
        type: newTicket.type,
        customerName: newTicket.customerName.trim(),
        customerPhone: newTicket.customerPhone,
        assignedTo: newTicket.assignedTo,
        status: 'Pending',
      });
      setIsCreateModalOpen(false);
      setNewTicket({ type: 'Appointment', customerName: '', customerPhone: '', assignedTo: '' });
      toast.success('工单已创建');
    } catch (e) {
      toast.error(`创建失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="p-4 bg-slate-50 min-h-screen">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">服务追踪中心</h2>
          <p className="text-sm text-slate-500 mt-1">全链路业务流转与自动化服务监控</p>
        </div>
        <div className="flex gap-3">
          <div className="bg-white rounded-lg p-1 border border-slate-200 flex">
            <button
              onClick={() => setViewMode('board')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${viewMode === 'board' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
            >
              看板视图
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${viewMode === 'list' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
            >
              列表视图
            </button>
          </div>
          <button
            onClick={() => setIsCreateModalOpen(true)}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all shadow-sm flex items-center gap-2 text-sm font-bold"
          >
            <Plus size={18} />
            发起服务
          </button>
        </div>
      </div>

      {viewMode === 'board' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pb-6 min-h-[calc(100vh-200px)]">
          {columns.map(column => (
            <div key={column.id} className="flex flex-col min-w-0">
              <div className="flex items-center justify-between mb-2.5 px-1">
                <div className="flex items-center gap-2">
                  <div className={`p-1.5 rounded-lg ${column.bg} ${column.color}`}>
                    <column.icon size={18} />
                  </div>
                  <h3 className="font-bold text-slate-800">{column.title}</h3>
                  <span className="bg-slate-200 text-slate-600 text-[10px] px-2 py-0.5 rounded-full font-bold">
                    {getTicketsByColumn(column.id).length}
                  </span>
                </div>
                <button className="text-slate-400 hover:text-slate-600">
                  <MoreHorizontal size={18} />
                </button>
              </div>

              <div className="space-y-2.5">
                {getTicketsByColumn(column.id).map(ticket => (
                  <motion.div
                    layoutId={ticket.id}
                    key={ticket.id}
                    onClick={() => setSelectedTicket(ticket)}
                    className="bg-white p-2.5 rounded-lg shadow-sm border border-slate-200 hover:border-blue-400 cursor-pointer transition-all group"
                  >
                    <div className="flex justify-between items-start mb-1.5">
                      <span className="text-[8px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                        {ticket.id}
                      </span>
                      <div className="flex gap-1">
                        {ticket.leadGrade && (
                          <span className={`px-1 py-0.5 rounded text-[8px] font-bold ${
                            ticket.leadGrade === 'A' ? 'bg-red-50 text-red-600' :
                            ticket.leadGrade === 'B' ? 'bg-orange-50 text-orange-600' :
                            'bg-slate-100 text-slate-600'
                          }`}>
                            {ticket.leadGrade}级
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold ${
                          ticket.status === 'InProgress' ? 'bg-blue-50 text-blue-600' :
                          ticket.status === 'Appointed' ? 'bg-purple-50 text-purple-600' :
                          ticket.status === 'Arrived' ? 'bg-indigo-50 text-indigo-600' :
                          ticket.status === 'Completed' ? 'bg-emerald-50 text-emerald-600' :
                          'bg-slate-100 text-slate-600'
                        }`}>
                          {ticketStatusLabel(ticket.status)}
                        </span>
                      </div>
                    </div>
                    <h4 className="font-bold text-[13px] text-slate-900 leading-tight mb-0.5 truncate">{ticket.customerName}</h4>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <p className="text-[10px] text-slate-500">{ticket.customerPhone}</p>
                    </div>

                    {ticket.appointmentTime && (
                      <div className="flex items-center gap-1 text-[8px] text-slate-600 bg-slate-50 p-1 rounded border border-slate-100 mb-1.5">
                        <Calendar size={10} className="text-blue-500" />
                        <span className="font-medium truncate">{ticket.appointmentTime}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-50">
                      <div className="flex items-center gap-1">
                        <div className="w-4 h-4 rounded-full bg-slate-100 flex items-center justify-center text-[8px] font-bold text-slate-600">
                          {ticket.assignedTo[0]}
                        </div>
                        <span className="text-[8px] text-slate-500 font-medium truncate max-w-[60px]">{ticket.assignedTo}</span>
                      </div>
                      <div className="flex items-center gap-0.5 text-[8px] text-slate-400">
                        <Clock size={10} />
                        {ticket.updatedAt.split(' ')[0]}
                      </div>
                    </div>
                  </motion.div>
                ))}
                {getTicketsByColumn(column.id).length === 0 && (
                  <div className="border-2 border-dashed border-slate-200 rounded-xl p-8 flex flex-col items-center justify-center text-slate-400">
                    <p className="text-xs font-medium">暂无服务任务</p>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/50">
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">服务信息</th>
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">客户</th>
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">当前阶段</th>
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">责任人</th>
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">更新时间</th>
                <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tickets.map(ticket => (
                <tr key={ticket.id} className="hover:bg-slate-50/50 transition-colors cursor-pointer" onClick={() => setSelectedTicket(ticket)}>
                  <td className="px-4 py-3">
                    <div className="flex flex-col">
                      <span className="text-[10px] font-mono text-slate-400 mb-0.5">{ticket.id}</span>
                      <span className="text-xs font-bold text-slate-900">{ticketTypeLabel(ticket.type)}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-slate-900">{ticket.customerName}</span>
                      <span className="text-[10px] text-slate-500">{ticket.customerPhone}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                      ticket.status === 'InProgress' ? 'bg-blue-50 text-blue-600' :
                      ticket.status === 'Appointed' ? 'bg-purple-50 text-purple-600' :
                      ticket.status === 'Completed' ? 'bg-emerald-50 text-emerald-600' :
                      'bg-slate-100 text-slate-600'
                    }`}>
                      {ticketStatusLabel(ticket.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[11px] text-slate-700">{ticket.assignedTo}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[11px] text-slate-500">{ticket.updatedAt}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button className="text-blue-600 hover:text-blue-700 font-bold text-[10px]">详情</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedTicket && (
        <TicketDetailDrawer
          ticket={selectedTicket}
          staffMembers={staffMembers}
          onClose={() => setSelectedTicket(null)}
          onAssign={handleAssign}
          onUpdate={updateTicketData}
          onAdvance={handleStatusUpdate}
        />
      )}

      <CreateTicketModal
        open={isCreateModalOpen}
        draft={newTicket}
        setDraft={setNewTicket}
        staffMembers={staffMembers}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateTicket}
      />
    </div>
  );
};

export default ServiceTracking;
