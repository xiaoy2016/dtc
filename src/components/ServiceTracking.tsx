import React, { useState } from 'react';
import { Ticket, TicketType, TicketStatus, ContentPlatform, ContentType, LeadGrade } from '../types';
import { MOCK_TICKETS } from '../constants';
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
  FileText
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const ServiceTracking: React.FC = () => {
  const [tickets, setTickets] = useState<Ticket[]>(MOCK_TICKETS.filter(t => t.type !== 'LeadFollowUp'));
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');

  const ticketTypeMap: Record<string, string> = {
    LeadFollowUp: '线索跟进',
    Appointment: '预约服务',
    Reception: '到店接待',
    Measurement: '上门量尺',
    Design: '方案设计',
    RequirementConfirmation: '需求确认',
    OperationalExecution: '运营执行'
  };

  const ticketStatusMap: Record<string, string> = {
    Pending: '待处理',
    InProgress: '执行中',
    ToBeAppointed: '已预约',
    Appointed: '已预约',
    Arrived: '已到店',
    Completed: '已完成',
    Terminated: '已终止'
  };

  const columns = [
    { id: 'Appointment', title: '已预约', icon: Calendar, color: 'text-purple-600', bg: 'bg-purple-50' },
    { id: 'Reception', title: '到店接待', icon: Store, color: 'text-amber-600', bg: 'bg-amber-50' },
    { id: 'Design', title: '方案/量尺', icon: Palette, color: 'text-indigo-600', bg: 'bg-indigo-50' },
    { id: 'Completed', title: '已完成', icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-emerald-50' }
  ];

  const getTicketsByColumn = (columnId: string) => {
    if (columnId === 'Completed') {
      return tickets.filter(t => t.status === 'Completed');
    }
    if (columnId === 'Design') {
      return tickets.filter(t => (t.type === 'Design' || t.type === 'Measurement') && t.status !== 'Completed');
    }
    return tickets.filter(t => t.type === columnId && t.status !== 'Completed');
  };

  const staffMembers = [
    { name: '销售主管-老王', role: 'Sales' },
    { name: '资深导购-小美', role: 'Sales' },
    { name: '设计师-阿华', role: 'Designer' },
    { name: '设计师-小陈', role: 'Designer' },
    { name: '设计师-老李', role: 'Designer' },
  ];

  const handleAssign = (ticketId: string, assignee: string) => {
    const now = new Date().toLocaleString();
    const updatedTickets = tickets.map(t => 
      t.id === ticketId 
        ? {
            ...t,
            assignedTo: assignee,
            updatedAt: now,
            statusHistory: [
              ...t.statusHistory,
              { status: t.status, updatedAt: now, updatedBy: '系统管理员', notes: `已指派给 ${assignee}` }
            ]
          }
        : t
    );
    setTickets(updatedTickets);
    if (selectedTicket?.id === ticketId) {
      setSelectedTicket(updatedTickets.find(t => t.id === ticketId) || null);
    }
  };

  const updateTicketData = (ticketId: string, data: Partial<Ticket>) => {
    const now = new Date().toLocaleString();
    const updatedTickets = tickets.map(t => 
      t.id === ticketId ? { ...t, ...data, updatedAt: now } : t
    );
    setTickets(updatedTickets);
    if (selectedTicket?.id === ticketId) {
      setSelectedTicket(updatedTickets.find(t => t.id === ticketId) || null);
    }
  };

  const handleStatusUpdate = (ticketId: string, newStatus: TicketStatus, notes?: string) => {
    const now = new Date().toLocaleString();
    let updatedTickets = [...tickets];
    const currentTicket = updatedTickets.find(t => t.id === ticketId);

    if (!currentTicket) return;

    // Update current ticket
    updatedTickets = updatedTickets.map(t => 
      t.id === ticketId 
        ? {
            ...t,
            status: newStatus,
            updatedAt: now,
            statusHistory: [
              ...t.statusHistory,
              { status: newStatus, updatedAt: now, updatedBy: '当前用户', notes }
            ]
          }
        : t
    );

    // Automation Logic: Create next ticket in workflow if current is completed
    if (newStatus === 'Completed') {
      let nextType: TicketType | null = null;
      let nextAssignee = currentTicket.assignedTo;

      if (currentTicket.type === 'LeadFollowUp') {
        nextType = 'Appointment';
        nextAssignee = '销售主管-老王'; // Re-assign to supervisor for appointment scheduling
      } else if (currentTicket.type === 'Appointment') {
        nextType = 'Reception';
        nextAssignee = '资深导购-小美'; // Assign to store staff
      } else if (currentTicket.type === 'Reception') {
        nextType = 'Design';
        nextAssignee = '设计师-阿华'; // Assign to designer
      } else if (currentTicket.type === 'Design') {
        nextType = 'RequirementConfirmation';
      }

      if (nextType) {
        const nextTicket: Ticket = {
          id: `S${Math.random().toString(36).substr(2, 5).toUpperCase()}`,
          type: nextType,
          status: 'Pending',
          customerName: currentTicket.customerName,
          customerPhone: currentTicket.customerPhone,
          assignedTo: nextAssignee,
          createdAt: now,
          updatedAt: now,
          attachments: [],
          relatedTicketIds: [currentTicket.id],
          statusHistory: [
            { status: 'Pending', updatedAt: now, updatedBy: '系统自动流转', notes: `由服务 ${currentTicket.id} 完成后自动触发` }
          ]
        };
        updatedTickets = [nextTicket, ...updatedTickets];
      }
    }

    setTickets(updatedTickets);
    // Update selected ticket if it's the one being modified
    if (selectedTicket?.id === ticketId) {
      setSelectedTicket(updatedTickets.find(t => t.id === ticketId) || null);
    }
  };

  const [newTicket, setNewTicket] = useState<Partial<Ticket>>({
    type: 'Appointment',
    status: 'Pending',
    customerName: '',
    customerPhone: '',
    attachments: [],
    statusHistory: []
  });

  const handleCreateTicket = () => {
    const now = new Date().toLocaleString();
    const ticketToAdd: Ticket = {
      ...newTicket,
      id: `S${Math.random().toString(36).substr(2, 5).toUpperCase()}`,
      createdAt: now,
      updatedAt: now,
      statusHistory: [
        { status: 'Pending', updatedAt: now, updatedBy: '系统自动派单', notes: '线索接入自动触发' }
      ]
    } as Ticket;

    setTickets([ticketToAdd, ...tickets]);
    setIsCreateModalOpen(false);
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pb-6 min-h-[calc(100vh-200px)]">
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
                        {ticket.type === 'LeadFollowUp' && ticket.leadGrade && (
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
                          {ticketStatusMap[ticket.status]}
                        </span>
                      </div>
                    </div>
                    <h4 className="font-bold text-[13px] text-slate-900 leading-tight mb-0.5 truncate">{ticket.customerName}</h4>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <p className="text-[10px] text-slate-500">{ticket.customerPhone}</p>
                      {ticket.type === 'LeadFollowUp' && (
                        <span className="text-[8px] text-slate-400 bg-slate-50 px-1 py-0.5 rounded border border-slate-100">
                          跟进
                        </span>
                      )}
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
                      <span className="text-xs font-bold text-slate-900">{ticketTypeMap[ticket.type]}</span>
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
                      {ticketStatusMap[ticket.status]}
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

      {/* Ticket Detail Drawer */}
      <AnimatePresence mode="wait">
        {selectedTicket && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedTicket(null)}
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
                      <span className="text-xs font-mono text-slate-400">{selectedTicket.id}</span>
                      <span className="px-2 py-0.5 bg-blue-50 text-blue-600 text-[10px] font-bold rounded uppercase">
                        {ticketTypeMap[selectedTicket.type]}
                      </span>
                    </div>
                    <h3 className="text-2xl font-bold text-slate-900">{selectedTicket.customerName}</h3>
                  </div>
                  <button 
                    onClick={() => setSelectedTicket(null)}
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
                            selectedTicket.status === s ? 'bg-blue-600 border-blue-600 text-white' : 
                            i < ['Pending', 'InProgress', 'Completed'].indexOf(selectedTicket.status) ? 'bg-emerald-500 border-emerald-500 text-white' :
                            'bg-white border-slate-200 text-slate-300'
                          }`}>
                            {i < ['Pending', 'InProgress', 'Completed'].indexOf(selectedTicket.status) ? <CheckCircle2 size={14} /> : <span className="text-[10px] font-bold">{i+1}</span>}
                          </div>
                          <span className="text-[10px] font-bold text-slate-500">{ticketStatusMap[s]}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Details */}
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">联系电话</label>
                      <p className="text-sm font-bold text-slate-900">{selectedTicket.customerPhone}</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">责任人</label>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">{selectedTicket.assignedTo}</p>
                        {(selectedTicket.type === 'Design' || selectedTicket.type === 'Measurement') && (
                          <select 
                            className="text-[10px] border border-slate-200 rounded px-1 py-0.5 bg-white outline-none focus:ring-1 focus:ring-blue-500"
                            onChange={(e) => handleAssign(selectedTicket.id, e.target.value)}
                            value={selectedTicket.assignedTo}
                          >
                            {staffMembers.filter(s => s.role === 'Designer').map(s => (
                              <option key={s.name} value={s.name}>{s.name}</option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                    {selectedTicket.appointmentTime && (
                      <div className="col-span-2">
                        <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约时间</label>
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <Calendar size={16} className="text-blue-600" />
                          {selectedTicket.appointmentTime}
                        </div>
                      </div>
                    )}
                    {selectedTicket.appointmentLocation && (
                      <div className="col-span-2">
                        <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约地点</label>
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <MapPin size={16} className="text-blue-600" />
                          {selectedTicket.appointmentLocation}
                        </div>
                      </div>
                    )}
                    {selectedTicket.type === 'Reception' && (
                      <div className="col-span-2 space-y-6">
                        {/* 1.4 方案介绍 */}
                        <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100">
                          <div className="flex items-center justify-between mb-3">
                            <label className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">1.4 方案介绍（需求具象化引导）</label>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-500">方案初步确认</span>
                              <input 
                                type="checkbox"
                                checked={selectedTicket.receptionSchemeConfirmed || false}
                                onChange={(e) => updateTicketData(selectedTicket.id, { receptionSchemeConfirmed: e.target.checked })}
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                            </div>
                          </div>
                          <textarea 
                            className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[80px] mb-3"
                            placeholder="记录方案讲解核心内容、客户修改意见等..."
                            value={selectedTicket.receptionSchemeNotes || ''}
                            onChange={(e) => updateTicketData(selectedTicket.id, { receptionSchemeNotes: e.target.value })}
                          />
                          <div className="flex gap-2">
                            <button className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 flex items-center gap-1.5 hover:bg-slate-50 transition-colors">
                              <FileText size={12} className="text-blue-500" />
                              调取DTC标准化方案
                            </button>
                            <button className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 flex items-center gap-1.5 hover:bg-slate-50 transition-colors">
                              <Plus size={12} className="text-blue-500" />
                              上传方案文件
                            </button>
                          </div>
                        </div>

                        {/* 1.5 深度需求沟通 */}
                        <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100">
                          <div className="flex items-center justify-between mb-4">
                            <label className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">1.5 需求沟通（核心环节）</label>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-500">需求确认完成</span>
                              <input 
                                type="checkbox"
                                checked={selectedTicket.receptionDeepDemands?.confirmed || false}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, confirmed: e.target.checked } 
                                })}
                                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                            </div>
                          </div>
                          
                          <div className="grid grid-cols-2 gap-3 mb-4">
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">装修风格</span>
                              <input 
                                type="text"
                                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
                                placeholder="如：现代简约"
                                value={selectedTicket.receptionDeepDemands?.style || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, style: e.target.value } 
                                })}
                              />
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">产品规格</span>
                              <input 
                                type="text"
                                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
                                placeholder="如：750*1500"
                                value={selectedTicket.receptionDeepDemands?.tileSpec || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, tileSpec: e.target.value } 
                                })}
                              />
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">装修预算</span>
                              <input 
                                type="text"
                                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
                                placeholder="如：5-10万"
                                value={selectedTicket.receptionDeepDemands?.budget || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, budget: e.target.value } 
                                })}
                              />
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">装修周期</span>
                              <input 
                                type="text"
                                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
                                placeholder="如：3个月"
                                value={selectedTicket.receptionDeepDemands?.cycle || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, cycle: e.target.value } 
                                })}
                              />
                            </div>
                          </div>

                          <div className="space-y-3">
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">特殊要求/交付预期</span>
                              <textarea 
                                className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px]"
                                placeholder="定制加工、专属铺贴、交付时间要求等..."
                                value={selectedTicket.receptionDeepDemands?.specialReqs || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, specialReqs: e.target.value } 
                                })}
                              />
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] text-slate-500">沟通要点记录</span>
                              <textarea 
                                className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px]"
                                placeholder="记录深度沟通中的核心要求和未确定事项..."
                                value={selectedTicket.receptionDeepDemands?.notes || ''}
                                onChange={(e) => updateTicketData(selectedTicket.id, { 
                                  receptionDeepDemands: { ...selectedTicket.receptionDeepDemands, notes: e.target.value } 
                                })}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    {selectedTicket.type === 'Design' && (
                      <div className="col-span-2 space-y-4">
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                          <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">设计方案要求</label>
                          <textarea 
                            className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[80px]"
                            placeholder="记录具体设计尺寸、材料要求、预算范围..."
                            value={selectedTicket.designRequirements || ''}
                            onChange={(e) => updateTicketData(selectedTicket.id, { designRequirements: e.target.value })}
                          />
                        </div>

                        {selectedTicket.status === 'InProgress' && (
                          <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-100 space-y-4">
                            <div className="flex items-center justify-between">
                              <label className="text-[10px] font-bold text-amber-600 uppercase block">成果录入 (完成工单必填)</label>
                              <span className="text-[9px] bg-amber-200 text-amber-700 px-1.5 py-0.5 rounded-full font-bold">待完善</span>
                            </div>
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                  效果图链接 (Renderings)
                                  {!selectedTicket.designFiles?.renderingsUrl && <span className="text-red-500">*</span>}
                                </span>
                                <input 
                                  type="text"
                                  className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                                  placeholder="请输入效果图展示链接..."
                                  value={selectedTicket.designFiles?.renderingsUrl || ''}
                                  onChange={(e) => updateTicketData(selectedTicket.id, { 
                                    designFiles: { ...selectedTicket.designFiles, renderingsUrl: e.target.value } 
                                  })}
                                />
                              </div>
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                  户型图/施工图链接 (Layout)
                                  {!selectedTicket.designFiles?.layoutUrl && <span className="text-red-500">*</span>}
                                </span>
                                <input 
                                  type="text"
                                  className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                                  placeholder="请输入户型图或施工图链接..."
                                  value={selectedTicket.designFiles?.layoutUrl || ''}
                                  onChange={(e) => updateTicketData(selectedTicket.id, { 
                                    designFiles: { ...selectedTicket.designFiles, layoutUrl: e.target.value } 
                                  })}
                                />
                              </div>
                            </div>
                          </div>
                        )}

                        {/* 关联的需求清单 (从接待阶段同步) */}
                        <div className="bg-blue-50/30 p-4 rounded-xl border border-blue-100/50">
                          <label className="text-[10px] font-bold text-blue-600 uppercase mb-2 block">参考需求清单 (来自接待环节)</label>
                          <div className="grid grid-cols-2 gap-2 text-[11px]">
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">风格偏好:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.style || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">产品规格:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.tileSpec || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">装修预算:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.budget || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">装修周期:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.cycle || '未记录'}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    {selectedTicket.type === 'Measurement' && (
                      <div className="col-span-2 space-y-4">
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                          <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">量尺地址</label>
                          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                            <MapPin size={16} className="text-blue-600" />
                            {selectedTicket.measurementAddress}
                          </div>
                        </div>

                        {selectedTicket.status === 'InProgress' && (
                          <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-100 space-y-4">
                            <div className="flex items-center justify-between">
                              <label className="text-[10px] font-bold text-amber-600 uppercase block">量尺结果录入 (完成工单必填)</label>
                              <span className="text-[9px] bg-amber-200 text-amber-700 px-1.5 py-0.5 rounded-full font-bold">待完善</span>
                            </div>
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                  户型尺寸数据 (Dimensions)
                                  {!selectedTicket.measurementData?.dimensions && <span className="text-red-500">*</span>}
                                </span>
                                <textarea 
                                  className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px] focus:ring-1 focus:ring-amber-500 outline-none"
                                  placeholder="请输入详细的户型尺寸数据..."
                                  value={selectedTicket.measurementData?.dimensions || ''}
                                  onChange={(e) => updateTicketData(selectedTicket.id, { 
                                    measurementData: { ...selectedTicket.measurementData, dimensions: e.target.value } 
                                  })}
                                />
                              </div>
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                  户型图链接 (Floor Plan)
                                  {!selectedTicket.measurementData?.floorPlanUrl && <span className="text-red-500">*</span>}
                                </span>
                                <input 
                                  type="text"
                                  className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                                  placeholder="请输入户型图链接..."
                                  value={selectedTicket.measurementData?.floorPlanUrl || ''}
                                  onChange={(e) => updateTicketData(selectedTicket.id, { 
                                    measurementData: { ...selectedTicket.measurementData, floorPlanUrl: e.target.value } 
                                  })}
                                />
                              </div>
                            </div>
                          </div>
                        )}

                        {/* 关联的需求清单 (从接待阶段同步) */}
                        <div className="bg-blue-50/30 p-4 rounded-xl border border-blue-100/50">
                          <label className="text-[10px] font-bold text-blue-600 uppercase mb-2 block">参考需求清单 (来自接待环节)</label>
                          <div className="grid grid-cols-2 gap-2 text-[11px]">
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">风格偏好:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.style || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">产品规格:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.tileSpec || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">装修预算:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.budget || '未记录'}</span>
                            </div>
                            <div className="flex justify-between border-b border-blue-100/50 pb-1">
                              <span className="text-slate-500">装修周期:</span>
                              <span className="font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.cycle || '未记录'}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    {selectedTicket.status === 'Completed' && (
                      <div className="col-span-2 space-y-6">
                        <div className="bg-emerald-50/50 p-6 rounded-2xl border border-emerald-100">
                          <div className="flex items-center gap-2 mb-6">
                            <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white">
                              <CheckCircle2 size={20} />
                            </div>
                            <div>
                              <h4 className="text-sm font-bold text-slate-900">工单已结案</h4>
                              <p className="text-[10px] text-emerald-600 font-medium">完整需求清单已生成</p>
                            </div>
                          </div>

                          <div className="space-y-6">
                            {/* 1. 接待阶段汇总 */}
                            <div className="space-y-3">
                              <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                                <Store size={14} /> 接待沟通汇总
                              </h5>
                              <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
                                <div className="grid grid-cols-2 gap-4">
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-400">装修风格</span>
                                    <p className="text-xs font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.style || '-'}</p>
                                  </div>
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-400">产品规格</span>
                                    <p className="text-xs font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.tileSpec || '-'}</p>
                                  </div>
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-400">装修预算</span>
                                    <p className="text-xs font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.budget || '-'}</p>
                                  </div>
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-400">装修周期</span>
                                    <p className="text-xs font-bold text-slate-700">{selectedTicket.receptionDeepDemands?.cycle || '-'}</p>
                                  </div>
                                </div>
                                <div className="pt-2 border-t border-slate-50">
                                  <span className="text-[10px] text-slate-400">核心需求/特殊要求</span>
                                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{selectedTicket.receptionDeepDemands?.specialReqs || '无特殊要求'}</p>
                                </div>
                              </div>
                            </div>

                            {/* 2. 量尺阶段汇总 */}
                            <div className="space-y-3">
                              <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                                <MapPin size={14} /> 量尺数据汇总
                              </h5>
                              <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
                                <div className="space-y-1">
                                  <span className="text-[10px] text-slate-400">量尺地址</span>
                                  <p className="text-xs font-bold text-slate-700">{selectedTicket.measurementAddress || '-'}</p>
                                </div>
                                <div className="space-y-1">
                                  <span className="text-[10px] text-slate-400">户型尺寸数据</span>
                                  <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded-lg mt-1 whitespace-pre-wrap">{selectedTicket.measurementData?.dimensions || '未录入'}</p>
                                </div>
                                {selectedTicket.measurementData?.floorPlanUrl && (
                                  <div className="pt-2">
                                    <a href={selectedTicket.measurementData.floorPlanUrl} target="_blank" rel="noreferrer" className="text-[10px] text-blue-600 font-bold flex items-center gap-1 hover:underline">
                                      <FileText size={12} /> 查看户型图
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* 3. 设计阶段汇总 */}
                            <div className="space-y-3">
                              <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                                <Palette size={14} /> 设计方案汇总
                              </h5>
                              <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
                                <div className="grid grid-cols-2 gap-4">
                                  {selectedTicket.designFiles?.renderingsUrl && (
                                    <a href={selectedTicket.designFiles.renderingsUrl} target="_blank" rel="noreferrer" className="p-3 bg-blue-50 rounded-xl border border-blue-100 flex flex-col items-center gap-2 hover:bg-blue-100 transition-colors">
                                      <Palette size={20} className="text-blue-600" />
                                      <span className="text-[10px] font-bold text-blue-700">查看效果图</span>
                                    </a>
                                  )}
                                  {selectedTicket.designFiles?.layoutUrl && (
                                    <a href={selectedTicket.designFiles.layoutUrl} target="_blank" rel="noreferrer" className="p-3 bg-indigo-50 rounded-xl border border-indigo-100 flex flex-col items-center gap-2 hover:bg-indigo-100 transition-colors">
                                      <FileText size={20} className="text-indigo-600" />
                                      <span className="text-[10px] font-bold text-indigo-700">查看施工图</span>
                                    </a>
                                  )}
                                </div>
                                <div className="pt-2 border-t border-slate-50">
                                  <span className="text-[10px] text-slate-400">设计方案说明</span>
                                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{selectedTicket.designRequirements || '无方案说明'}</p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  {selectedTicket.status !== 'Completed' && (
                    <div className="space-y-3 pt-6 border-t border-slate-100">
                      <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">下一步动作</h4>
                      
                      {selectedTicket.status === 'Pending' && (
                        <button 
                          onClick={() => handleStatusUpdate(selectedTicket.id, 'InProgress', '已确认接单并开始处理')}
                          className="w-full py-3 bg-slate-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-800 transition-all"
                        >
                          <ArrowRight size={18} />
                          确认接单/开始跟进
                        </button>
                      )}

                      {selectedTicket.type === 'LeadFollowUp' && selectedTicket.status === 'InProgress' && (
                        <button 
                          onClick={() => handleStatusUpdate(selectedTicket.id, 'ToBeAppointed', '已完成初步沟通，等待预约')}
                          className="w-full py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-blue-700 transition-all"
                        >
                          <Calendar size={18} />
                          发起预约申请
                        </button>
                      )}
                      {selectedTicket.type === 'LeadFollowUp' && selectedTicket.status === 'ToBeAppointed' && (
                        <button 
                          onClick={() => handleStatusUpdate(selectedTicket.id, 'Appointed', '客户已确认预约时间')}
                          className="w-full py-3 bg-purple-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-purple-700 transition-all"
                        >
                          <Calendar size={18} />
                          确认预约成功
                        </button>
                      )}
                      {selectedTicket.type === 'Appointment' && selectedTicket.status === 'Appointed' && (
                        <button 
                          onClick={() => handleStatusUpdate(selectedTicket.id, 'Arrived', '客户已按时到店')}
                          className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-indigo-700 transition-all"
                        >
                          <Store size={18} />
                          确认客户到店
                        </button>
                      )}
                      {selectedTicket.status === 'Arrived' && (
                        <button 
                          onClick={() => handleStatusUpdate(selectedTicket.id, 'Completed', '接待完成，转入方案设计阶段')}
                          className="w-full py-3 bg-emerald-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-emerald-700 transition-all"
                        >
                          <CheckCircle2 size={18} />
                          完成当前阶段
                        </button>
                      )}
                      {selectedTicket.status === 'InProgress' && selectedTicket.type !== 'LeadFollowUp' && (
                        <button 
                          onClick={() => {
                            // Validation for Design and Measurement
                            if (selectedTicket.type === 'Design') {
                              if (!selectedTicket.designFiles?.renderingsUrl || !selectedTicket.designFiles?.layoutUrl) {
                                alert('请先录入效果图和户型图链接才能完成工单');
                                return;
                              }
                            }
                            if (selectedTicket.type === 'Measurement') {
                              if (!selectedTicket.measurementData?.dimensions || !selectedTicket.measurementData?.floorPlanUrl) {
                                alert('请先录入量尺尺寸和户型图链接才能完成工单');
                                return;
                              }
                            }
                            handleStatusUpdate(selectedTicket.id, 'Completed', '任务已处理完成');
                          }}
                          className={`w-full py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all ${
                            (selectedTicket.type === 'Design' && (!selectedTicket.designFiles?.renderingsUrl || !selectedTicket.designFiles?.layoutUrl)) ||
                            (selectedTicket.type === 'Measurement' && (!selectedTicket.measurementData?.dimensions || !selectedTicket.measurementData?.floorPlanUrl))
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
                  )}

                  {/* History */}
                  <div>
                    <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                      <History size={16} />
                      服务生命周期
                    </h4>
                    <div className="space-y-4">
                      {selectedTicket.statusHistory.map((h, i) => (
                        <div key={i} className="flex gap-4 relative">
                          {i !== selectedTicket.statusHistory.length - 1 && (
                            <div className="absolute left-2 top-6 w-0.5 h-full bg-slate-100" />
                          )}
                          <div className="w-4 h-4 rounded-full bg-slate-200 mt-1 shrink-0 flex items-center justify-center">
                            <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-xs font-bold text-slate-900">{ticketStatusMap[h.status]}</span>
                              <span className="text-[10px] text-slate-400">{h.updatedAt}</span>
                            </div>
                            <p className="text-xs text-slate-500">{h.notes || '状态更新'}</p>
                            <p className="text-[10px] text-slate-400 mt-1">处理人：{h.updatedBy}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Create Modal */}
      <AnimatePresence>
        {isCreateModalOpen && (
          <div className="fixed inset-0 flex items-center justify-center z-[60] p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsCreateModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden relative z-10"
            >
              <div className="p-8 border-b border-slate-100">
                <h3 className="text-xl font-bold text-slate-900">发起服务任务</h3>
                <p className="text-sm text-slate-500 mt-1">为特定线索或客户创建业务执行任务</p>
              </div>
              <div className="p-8 space-y-6">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">服务类型</label>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(ticketTypeMap).slice(1, 5).map(([key, value]) => (
                        <button
                          key={key}
                          onClick={() => setNewTicket({...newTicket, type: key as TicketType})}
                          className={`p-3 rounded-xl border-2 text-left transition-all ${newTicket.type === key ? 'border-blue-600 bg-blue-50' : 'border-slate-100 hover:border-slate-200'}`}
                        >
                          <span className={`text-xs font-bold block ${newTicket.type === key ? 'text-blue-600' : 'text-slate-600'}`}>{value}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">客户姓名</label>
                    <input 
                      type="text" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={newTicket.customerName}
                      onChange={(e) => setNewTicket({...newTicket, customerName: e.target.value})}
                      placeholder="张先生"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">联系电话</label>
                    <input 
                      type="text" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={newTicket.customerPhone}
                      onChange={(e) => setNewTicket({...newTicket, customerPhone: e.target.value})}
                      placeholder="13800000000"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">指派责任人</label>
                    <select 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={newTicket.assignedTo}
                      onChange={(e) => setNewTicket({...newTicket, assignedTo: e.target.value})}
                    >
                      <option value="">选择员工</option>
                      {staffMembers.map(s => (
                        <option key={s.name} value={s.name}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              <div className="p-8 bg-slate-50 flex gap-4">
                <button 
                  onClick={() => setIsCreateModalOpen(false)}
                  className="flex-1 py-3 text-sm font-bold text-slate-500 hover:text-slate-700"
                >
                  取消
                </button>
                <button 
                  onClick={handleCreateTicket}
                  disabled={!newTicket.customerName || !newTicket.assignedTo}
                  className="flex-1 py-3 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800 disabled:opacity-50 shadow-lg shadow-slate-200"
                >
                  确认发起
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ServiceTracking;