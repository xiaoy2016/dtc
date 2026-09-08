import React, { useState } from 'react';
import { MOCK_LEADS } from '../mocks/leads';
import { Lead, LeadStatus, LeadGrade, LeadSource } from '../types';
import { 
  Search, 
  Filter, 
  MoreHorizontal, 
  Plus, 
  Phone, 
  MessageSquare, 
  FileText, 
  Clock, 
  Calendar, 
  User, 
  ChevronRight,
  Send,
  CheckCircle2,
  XCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const StatusBadge = ({ status }: { status: string }) => {
  const styles: any = {
    'Following': 'bg-amber-50 text-amber-600 border-amber-100',
    'Valid': 'bg-indigo-50 text-indigo-600 border-indigo-100',
    'Invalid': 'bg-slate-50 text-slate-500 border-slate-100',
    'Appointed': 'bg-emerald-50 text-emerald-600 border-emerald-100',
  };
  const labels: any = {
    'Following': '跟进中',
    'Valid': '有效线索',
    'Invalid': '无效线索',
    'Appointed': '已预约',
  };
  return (
    <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${styles[status]}`}>
      {labels[status]}
    </span>
  );
};

const GradeBadge = ({ grade }: { grade: string }) => {
  const styles: any = {
    'A': 'bg-rose-50 text-rose-600 border-rose-100',
    'B': 'bg-blue-50 text-blue-600 border-blue-100',
    'C': 'bg-slate-50 text-slate-500 border-slate-100',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${styles[grade]}`}>
      {grade} 级
    </span>
  );
};

const SourceBadge = ({ source }: { source: string }) => {
  const styles: any = {
    'HQ_Recommended': 'bg-indigo-50 text-indigo-600 border-indigo-100',
    'ShortVideo': 'bg-rose-50 text-rose-600 border-rose-100',
    'RedNote': 'bg-pink-50 text-pink-600 border-pink-100',
    'WeChatChannels': 'bg-teal-50 text-teal-600 border-teal-100',
    'OfficialAccount': 'bg-blue-50 text-blue-600 border-blue-100',
    'PrivateMessage': 'bg-cyan-50 text-cyan-600 border-cyan-100',
    'Store': 'bg-amber-50 text-amber-600 border-amber-100',
    'Referral': 'bg-emerald-50 text-emerald-600 border-emerald-100',
    'SystemCaptured': 'bg-purple-50 text-purple-600 border-purple-100',
    'ManualEntry': 'bg-slate-50 text-slate-600 border-slate-100',
  };
  const labels: any = {
    'HQ_Recommended': '总部推荐',
    'ShortVideo': '短视频',
    'RedNote': '小红书',
    'WeChatChannels': '视频号',
    'OfficialAccount': '公众号',
    'PrivateMessage': '私信',
    'Store': '门店',
    'Referral': '转介绍',
    'SystemCaptured': '系统捉取',
    'ManualEntry': '人工录入',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${styles[source] || 'bg-slate-50 text-slate-500 border-slate-100'}`}>
      {labels[source] || '其他来源'}
    </span>
  );
};

export default function LeadManagement() {
  const [leads, setLeads] = useState<Lead[]>(MOCK_LEADS);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [isFollowUpModalOpen, setIsFollowUpModalOpen] = useState(false);
  const [isAppointmentModalOpen, setIsAppointmentModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [followUpNote, setFollowUpNote] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [updatedGrade, setUpdatedGrade] = useState<LeadGrade | ''>('');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [appointmentData, setAppointmentData] = useState({
    date: '',
    time: '',
    location: '门店',
    notes: ''
  });
  const [newLeadData, setNewLeadData] = useState({
    name: '',
    phone: '',
    source: 'ManualEntry' as LeadSource,
    grade: 'B' as LeadGrade,
    demand: '',
    budget: 0
  });

  const handleFollowUp = () => {
    if (!selectedLead) return;

    const now = new Date().toISOString().split('T')[0];
    const updatedLeads = leads.map(l => {
      if (l.id === selectedLead.id) {
        return {
          ...l,
          status: 'Following' as LeadStatus,
          grade: (updatedGrade || l.grade) as LeadGrade,
          nextFollowUp: nextFollowUpDate || l.nextFollowUp,
          followUpCount: l.followUpCount + 1,
          followUpHistory: [
            {
              date: now,
              content: followUpNote,
              user: '当前用户',
              nextFollowUp: nextFollowUpDate
            },
            ...l.followUpHistory
          ]
        };
      }
      return l;
    });

    setLeads(updatedLeads);
    setSelectedLead(updatedLeads.find(l => l.id === selectedLead.id) || null);
    setIsFollowUpModalOpen(false);
    setFollowUpNote('');
    setNextFollowUpDate('');
    setUpdatedGrade('');
  };

  const handleConfirmAppointment = () => {
    if (!selectedLead) return;

    const now = new Date().toLocaleString();
    
    // 1. Update Lead Status
    const updatedLeads = leads.map(l => {
      if (l.id === selectedLead.id) {
        return {
          ...l,
          status: 'Appointed' as LeadStatus,
          isCustomerCreated: true,
          followUpHistory: [
            {
              date: now.split(' ')[0],
              content: `确认预约：${appointmentData.date} ${appointmentData.time} @ ${appointmentData.location}. 备注: ${appointmentData.notes}`,
              user: '当前用户'
            },
            ...l.followUpHistory
          ]
        };
      }
      return l;
    });
    setLeads(updatedLeads);

    // 2. Simulate Customer Creation (建档)
    console.log('Customer Profile Created:', {
      name: selectedLead.name,
      phone: selectedLead.phone,
      source: selectedLead.source,
      createdAt: now
    });

    // 3. Trigger Service Tracking (派发预约单)
    alert(`预约成功！已为 ${selectedLead.name} 建立客户档案，并派发预约单至服务追踪中心。`);
    
    setIsAppointmentModalOpen(false);
    setSelectedLead(null);
  };

  const handleUpdateStatus = (status: LeadStatus) => {
    if (!selectedLead) return;
    const updatedLeads = leads.map(l => {
      if (l.id === selectedLead.id) {
        return { ...l, status };
      }
      return l;
    });
    setLeads(updatedLeads);
    setSelectedLead({ ...selectedLead, status });
    
    const statusLabels: any = {
      'Following': '跟进中',
      'Valid': '有效线索',
      'Invalid': '无效线索',
      'Appointed': '已预约',
    };
    alert(`线索状态已更新为：${statusLabels[status]}`);
  };

  const handleCreateLead = () => {
    const newLead: Lead = {
      id: `L${Date.now()}`,
      ...newLeadData,
      status: 'Valid',
      followUpCount: 0,
      createdAt: new Date().toISOString().split('T')[0],
      nextFollowUp: '待定',
      followUpHistory: [],
      isCustomerCreated: false
    };
    setLeads([newLead, ...leads]);
    setIsCreateModalOpen(false);
    setNewLeadData({
      name: '',
      phone: '',
      source: 'ManualEntry',
      grade: 'B',
      demand: '',
      budget: 0
    });
    alert('线索录入成功！');
  };

  const handleDispatchTicket = (lead: Lead) => {
    alert(`已为 ${lead.name} 派发跟进任务给销售主管`);
  };

  const filteredLeads = leads.filter(lead => {
    const matchesStatus = statusFilter === 'All' || lead.status === statusFilter;
    const matchesSearch = lead.name.includes(searchQuery) || 
                         lead.phone.includes(searchQuery) || 
                         lead.demand.includes(searchQuery);
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 w-full sm:w-auto flex-1">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input 
              type="text" 
              placeholder="搜索姓名、电话..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-sm"
            />
          </div>
          <div className="flex bg-white rounded-xl p-1 border border-slate-200 w-full sm:w-auto overflow-x-auto">
            {['All', 'Valid', 'Following', 'Appointed', 'Invalid'].map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status as any)}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  statusFilter === status 
                    ? 'bg-slate-900 text-white shadow-sm' 
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                {status === 'All' ? '全部' : 
                 status === 'Valid' ? '有效线索' : 
                 status === 'Following' ? '跟进中' : 
                 status === 'Appointed' ? '已预约' : '无效'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <button className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 transition-all text-sm font-medium">
            <Filter size={18} />
            <span>更多筛选</span>
          </button>
          <button 
            onClick={() => setIsCreateModalOpen(true)}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all text-sm font-bold shadow-lg shadow-blue-500/20"
          >
            <Plus size={18} />
            <span>手动录入</span>
          </button>
        </div>
      </div>

      {/* Leads Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100">
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">线索信息</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">来源类型</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">意向分级</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">装修需求</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">下次跟进</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">状态</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {filteredLeads.map((lead) => (
                <motion.tr 
                  key={lead.id} 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  onClick={() => setSelectedLead(lead)}
                  className="hover:bg-slate-50/50 transition-colors group cursor-pointer"
                >
                  <td className="px-6 py-4">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{lead.name}</p>
                      <p className="text-xs text-slate-500 font-mono">{lead.phone}</p>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <SourceBadge source={lead.source} />
                  </td>
                  <td className="px-6 py-4">
                    <GradeBadge grade={lead.grade} />
                  </td>
                  <td className="px-6 py-4">
                    <p className="text-xs text-slate-600 truncate max-w-[150px]">{lead.demand}</p>
                  </td>
                  <td className="px-6 py-4">
                    <p className="text-xs font-bold text-slate-900">{lead.nextFollowUp}</p>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={lead.status} />
                      {lead.isCustomerCreated && (
                        <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded text-[10px] font-bold">
                          已建档
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedLead(lead);
                          setIsFollowUpModalOpen(true);
                        }}
                        className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" 
                        title="录入跟进"
                      >
                        <MessageSquare size={16} />
                      </button>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedLead(lead);
                          setIsAppointmentModalOpen(true);
                        }}
                        className="p-2 text-purple-600 hover:bg-purple-50 rounded-lg transition-colors" 
                        title="确认预约"
                      >
                        <Calendar size={16} />
                      </button>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          const updatedLeads = leads.map(l => {
                            if (l.id === lead.id) return { ...l, status: 'Invalid' as LeadStatus };
                            return l;
                          });
                          setLeads(updatedLeads);
                          alert('已将线索标记为无效');
                        }}
                        className="p-2 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors"
                        title="标记为无效"
                      >
                        <XCircle size={16} />
                      </button>
                      <button className="p-2 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors">
                        <MoreHorizontal size={16} />
                      </button>
                    </div>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-slate-100 flex justify-between items-center bg-slate-50/30">
          <p className="text-xs text-slate-400">显示 1 到 {filteredLeads.length} 条，共 {filteredLeads.length} 条线索</p>
          <div className="flex gap-2">
            <button className="px-3 py-1 border border-slate-200 rounded-lg text-xs disabled:opacity-50" disabled>上一页</button>
            <button className="px-3 py-1 border border-slate-200 rounded-lg text-xs bg-white shadow-sm">1</button>
            <button className="px-3 py-1 border border-slate-200 rounded-lg text-xs hover:bg-white transition-all">下一页</button>
          </div>
        </div>
      </div>

      {/* Lead Detail Drawer */}
      <AnimatePresence>
        {selectedLead && !isFollowUpModalOpen && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedLead(null)}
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
                      <SourceBadge source={selectedLead.source} />
                      <GradeBadge grade={selectedLead.grade} />
                    </div>
                    <h3 className="text-2xl font-bold text-slate-900">{selectedLead.name}</h3>
                    <p className="text-sm text-slate-500 font-mono mt-1">{selectedLead.phone}</p>
                  </div>
                  <button 
                    onClick={() => setSelectedLead(null)}
                    className="p-2 hover:bg-slate-100 rounded-full transition-colors"
                  >
                    <MoreHorizontal className="rotate-90" />
                  </button>
                </div>

                <div className="space-y-8">
                  {/* Quick Actions */}
                  <div className="flex gap-3">
                    <button 
                      onClick={() => setIsFollowUpModalOpen(true)}
                      className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-blue-700 transition-all"
                    >
                      <MessageSquare size={18} />
                      录入跟进
                    </button>
                    <button 
                      onClick={() => setIsAppointmentModalOpen(true)}
                      className="flex-1 py-2.5 bg-purple-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-purple-700 transition-all"
                    >
                      <Calendar size={18} />
                      确认预约
                    </button>
                    <button className="px-4 py-2.5 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 transition-all">
                      <Phone size={18} />
                    </button>
                  </div>

                  {/* Status Marking */}
                  <div>
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">状态标记</h4>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { status: 'Following', label: '标记跟进中', icon: Clock, color: 'amber' },
                        { status: 'Invalid', label: '标记为无效', icon: XCircle, color: 'slate' },
                        { status: 'Valid', label: '标记为有效', icon: CheckCircle2, color: 'indigo' },
                      ].map((item) => (
                        <button
                          key={item.status}
                          onClick={() => handleUpdateStatus(item.status as LeadStatus)}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all border ${
                            selectedLead.status === item.status 
                              ? `bg-${item.color}-50 text-${item.color}-600 border-${item.color}-200` 
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <item.icon size={14} />
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Info Grid */}
                  <div className="grid grid-cols-2 gap-6 bg-slate-50 p-6 rounded-2xl border border-slate-100">
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">线索状态</label>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={selectedLead.status} />
                        {selectedLead.isCustomerCreated && (
                          <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded text-[10px] font-bold">
                            已建档
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">跟进次数</label>
                      <p className="text-sm font-bold text-slate-900">{selectedLead.followUpCount} 次</p>
                    </div>
                    <div className="col-span-2">
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">装修需求</label>
                      <p className="text-sm text-slate-700">{selectedLead.demand}</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预算范围</label>
                      <p className="text-sm font-bold text-slate-900">¥ {selectedLead.budget.toLocaleString()}</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">下次跟进</label>
                      <p className="text-sm font-bold text-blue-600">{selectedLead.nextFollowUp}</p>
                    </div>
                  </div>

                  {/* Follow-up History */}
                  <div>
                    <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                      <Clock size={16} />
                      跟进历史记录
                    </h4>
                    <div className="space-y-6">
                      {selectedLead.followUpHistory.length > 0 ? (
                        selectedLead.followUpHistory.map((h, i) => (
                          <div key={i} className="flex gap-4 relative">
                            {i !== selectedLead.followUpHistory.length - 1 && (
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
        )}
      </AnimatePresence>

      {/* Follow-up Modal */}
      <AnimatePresence>
        {isFollowUpModalOpen && selectedLead && (
          <div className="fixed inset-0 flex items-center justify-center z-[60] p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsFollowUpModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden relative z-10"
            >
              <div className="p-8 border-b border-slate-100">
                <h3 className="text-xl font-bold text-slate-900">录入跟进记录</h3>
                <p className="text-sm text-slate-500 mt-1">记录与客户 {selectedLead.name} 的最新沟通情况</p>
              </div>
              <div className="p-8 space-y-6">
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">跟进内容</label>
                  <textarea 
                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[120px]"
                    placeholder="请输入沟通详情、客户反馈等..."
                    value={followUpNote}
                    onChange={(e) => setFollowUpNote(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">意向分级更新</label>
                    <select 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={updatedGrade}
                      onChange={(e) => setUpdatedGrade(e.target.value as LeadGrade)}
                    >
                      <option value="">保持当前 ({selectedLead.grade}级)</option>
                      <option value="A">A 级 (高意向)</option>
                      <option value="B">B 级 (中意向)</option>
                      <option value="C">C 级 (低意向)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">下次跟进日期</label>
                    <input 
                      type="date" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={nextFollowUpDate}
                      onChange={(e) => setNextFollowUpDate(e.target.value)}
                    />
                  </div>
                </div>
              </div>
              <div className="p-8 bg-slate-50 flex gap-4">
                <button 
                  onClick={() => setIsFollowUpModalOpen(false)}
                  className="flex-1 py-3 text-sm font-bold text-slate-500 hover:text-slate-700"
                >
                  取消
                </button>
                <button 
                  onClick={handleFollowUp}
                  disabled={!followUpNote}
                  className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50 shadow-lg shadow-blue-500/20"
                >
                  提交跟进
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Appointment Modal */}
      <AnimatePresence>
        {isAppointmentModalOpen && selectedLead && (
          <div className="fixed inset-0 flex items-center justify-center z-[60] p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAppointmentModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden relative z-10"
            >
              <div className="p-8 border-b border-slate-100">
                <h3 className="text-xl font-bold text-slate-900">发起预约申请</h3>
                <p className="text-sm text-slate-500 mt-1">为客户 {selectedLead.name} 安排到店或上门服务</p>
              </div>
              <div className="p-8 space-y-6">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约日期</label>
                    <input 
                      type="date" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={appointmentData.date}
                      onChange={(e) => setAppointmentData({...appointmentData, date: e.target.value})}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约时间</label>
                    <input 
                      type="time" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={appointmentData.time}
                      onChange={(e) => setAppointmentData({...appointmentData, time: e.target.value})}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约地点</label>
                    <select 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={appointmentData.location}
                      onChange={(e) => setAppointmentData({...appointmentData, location: e.target.value})}
                    >
                      <option value="门店">门店接待</option>
                      <option value="客户家">上门量尺</option>
                      <option value="其他">其他地点</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约备注</label>
                    <textarea 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[80px]"
                      placeholder="记录客户特殊要求..."
                      value={appointmentData.notes}
                      onChange={(e) => setAppointmentData({...appointmentData, notes: e.target.value})}
                    />
                  </div>
                </div>
              </div>
              <div className="p-8 bg-slate-50 flex gap-4">
                <button 
                  onClick={() => setIsAppointmentModalOpen(false)}
                  className="flex-1 py-3 text-sm font-bold text-slate-500 hover:text-slate-700"
                >
                  取消
                </button>
                <button 
                  onClick={handleConfirmAppointment}
                  disabled={!appointmentData.date || !appointmentData.time}
                  className="flex-1 py-3 bg-purple-600 text-white rounded-xl text-sm font-bold hover:bg-purple-700 disabled:opacity-50 shadow-lg shadow-purple-500/20"
                >
                  确认预约并建档
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Create Lead Modal */}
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
                <h3 className="text-xl font-bold text-slate-900">手动录入线索</h3>
                <p className="text-sm text-slate-500 mt-1">录入新的潜在客户信息</p>
              </div>
              <div className="p-8 space-y-6">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">客户姓名</label>
                    <input 
                      type="text" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      placeholder="请输入姓名"
                      value={newLeadData.name}
                      onChange={(e) => setNewLeadData({...newLeadData, name: e.target.value})}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">联系电话</label>
                    <input 
                      type="tel" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      placeholder="请输入电话"
                      value={newLeadData.phone}
                      onChange={(e) => setNewLeadData({...newLeadData, phone: e.target.value})}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">来源类型</label>
                    <select 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={newLeadData.source}
                      onChange={(e) => setNewLeadData({...newLeadData, source: e.target.value as LeadSource})}
                    >
                      <option value="ManualEntry">人工录入</option>
                      <option value="SystemCaptured">系统捉取</option>
                      <option value="HQ_Recommended">总部推荐</option>
                      <option value="ShortVideo">短视频(抖音/快手)</option>
                      <option value="RedNote">小红书</option>
                      <option value="WeChatChannels">视频号</option>
                      <option value="OfficialAccount">公众号</option>
                      <option value="PrivateMessage">私信</option>
                      <option value="Store">门店</option>
                      <option value="Referral">转介绍</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">意向分级</label>
                    <select 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={newLeadData.grade}
                      onChange={(e) => setNewLeadData({...newLeadData, grade: e.target.value as LeadGrade})}
                    >
                      <option value="A">A 级 (高意向)</option>
                      <option value="B">B 级 (中意向)</option>
                      <option value="C">C 级 (低意向)</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">装修需求</label>
                    <textarea 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[80px]"
                      placeholder="例如：三室两厅，现代简约风格..."
                      value={newLeadData.demand}
                      onChange={(e) => setNewLeadData({...newLeadData, demand: e.target.value})}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预算范围 (元)</label>
                    <input 
                      type="number" 
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      placeholder="请输入预估金额"
                      value={newLeadData.budget || ''}
                      onChange={(e) => setNewLeadData({...newLeadData, budget: Number(e.target.value)})}
                    />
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
                  onClick={handleCreateLead}
                  disabled={!newLeadData.name || !newLeadData.phone}
                  className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50 shadow-lg shadow-blue-500/20"
                >
                  确认录入
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

