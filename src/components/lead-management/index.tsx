import { useState, useMemo, useEffect, useCallback } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  Calendar,
  Filter,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  XCircle,
  Loader2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCaptureStore } from '@/store/capture';
import { useLeadsStore, type LeadRecord, type LeadGrade } from '@/store/leads';
import { useContractsStore } from '@/store/contracts';
import { useTicketsStore } from '@/store/tickets';
import type { LeadStatus } from '@/types';
import { GradeBadge, SourceBadge, StatusBadge } from './Common';
import LeadDetailDrawer from './parts/LeadDetailDrawer';
import FollowUpModal from './parts/FollowUpModal';
import AppointmentModal, { type AppointmentData } from './parts/AppointmentModal';
import CreateLeadModal, { type NewLeadData } from './parts/CreateLeadModal';
import { uid } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';

const EMPTY_NEW_LEAD: NewLeadData = {
  name: '',
  phone: '',
  source: 'ManualEntry',
  grade: 'B',
  demand: '',
  budget: 0,
};

const EMPTY_APPOINTMENT: AppointmentData = {
  date: '',
  time: '',
  location: '门店',
  notes: '',
};

export default function LeadManagement() {
  // 从 leads store 读取（已持久化到 SQLite）
  const items = useLeadsStore((s) => s.items);
  const load = useLeadsStore((s) => s.load);
  const loaded = useLeadsStore((s) => s.loaded);
  const updating = useLeadsStore((s) => s.update);
  const upsertOne = useLeadsStore((s) => s.upsert);
  const removing = useLeadsStore((s) => s.remove);
  const migrating = useLeadsStore((s) => s.migrateFromCapture);
  const convertToContract = useLeadsStore((s) => s.convertToContract);
  const contractsReload = useContractsStore((s) => s.reload);

  // tickets store（跨模块联动：预约确认 → 自动创建 Appointment 工单）
  const createTicket = useTicketsStore((s) => s.insert);

  // capture pool（只读，用于首次迁移）
  const capturePool = useCaptureStore((s) => s.pool);

  // 组件挂载时：从 SQLite 加载 + 从 capture pool 迁移存量
  useEffect(() => {
    if (!loaded) {
      void (async () => {
        await load();
        // 一次性迁移：capture pool 中有但 leads 表中没有的
        if (capturePool.length > 0) {
          const { inserted, skipped } = await migrating(capturePool);
          if (inserted > 0) {
            toast.info(`从线索池迁移 ${inserted} 条，${skipped} 条已存在`);
          }
        }
      })();
    }
  }, [loaded, load, migrating, capturePool.length]);

  const [selectedLead, setSelectedLead] = useState<LeadRecord | null>(null);
  const [isFollowUpModalOpen, setIsFollowUpModalOpen] = useState(false);
  const [isAppointmentModalOpen, setIsAppointmentModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [followUpNote, setFollowUpNote] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [updatedGrade, setUpdatedGrade] = useState<LeadGrade | ''>('');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [appointmentData, setAppointmentData] = useState<AppointmentData>(EMPTY_APPOINTMENT);
  const [newLeadData, setNewLeadData] = useState<NewLeadData>(EMPTY_NEW_LEAD);

  const filteredLeads = useMemo(() => {
    return items.filter((lead) => {
      const matchesStatus = statusFilter === 'All' || lead.status === statusFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        lead.name.toLowerCase().includes(q) ||
        (lead.phone ?? '').toLowerCase().includes(q) ||
        (lead.demand ?? '').toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [items, statusFilter, searchQuery]);

  /* ---------- 写操作：全部走 useLeadsStore.update（→ SQLite） ---------- */

  const handleFollowUp = async () => {
    if (!selectedLead) return;
    const now = new Date().toISOString().split('T')[0];
    const currentHistory = selectedLead.followUpHistory ?? [];
    const nextGrade = (updatedGrade || selectedLead.grade) as LeadGrade;

    const patch = {
      status: 'Following' as LeadStatus,
      grade: nextGrade,
      nextFollowUp: nextFollowUpDate || selectedLead.nextFollowUp,
      followUpCount: (selectedLead.followUpCount ?? 0) + 1,
      followUpHistory: [
        {
          date: now,
          content: followUpNote,
          user: '当前用户',
          nextFollowUp: nextFollowUpDate || undefined,
        },
        ...currentHistory,
      ],
    };

    try {
      await updating(selectedLead.id, patch);
      // 关闭弹窗 & 同步 selectedLead 显示
      setSelectedLead((prev) =>
        prev ? { ...prev, ...patch } : null
      );
      setIsFollowUpModalOpen(false);
      setFollowUpNote('');
      setNextFollowUpDate('');
      setUpdatedGrade('');
      toast.success('跟进记录已保存');
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  const handleConfirmAppointment = async () => {
    if (!selectedLead) return;
    const now = new Date().toLocaleString();
    const currentHistory = selectedLead.followUpHistory ?? [];

    const patch = {
      status: 'Appointed' as LeadStatus,
      isCustomerCreated: true,
      followUpHistory: [
        {
          date: now.split(' ')[0],
          content: `确认预约：${appointmentData.date} ${appointmentData.time} @ ${appointmentData.location}. 备注: ${appointmentData.notes}`,
          user: '当前用户',
        },
        ...currentHistory,
      ],
    };

    try {
      await updating(selectedLead.id, patch);

      // 跨模块联动：预约确认 → 自动创建 Appointment 工单
      try {
        await createTicket({
          type: 'Appointment',
          status: 'Pending',
          leadId: selectedLead.id,
          customerName: selectedLead.name,
          customerPhone: selectedLead.phone,
          leadGrade: selectedLead.grade ?? null,
          appointmentTime: `${appointmentData.date}T${appointmentData.time}`,
          appointmentLocation: appointmentData.location,
          contactPerson: selectedLead.name,
          communicationNotes: appointmentData.notes,
          demandPreference: selectedLead.demand,
          budget: selectedLead.budget || undefined,
        });
      } catch (ticketErr) {
        console.warn('[LeadManagement] Appointment 工单创建失败（不影响预约流程）:', ticketErr);
      }

      setIsAppointmentModalOpen(false);
      setSelectedLead(null);
      setAppointmentData(EMPTY_APPOINTMENT);
      toast.success('预约已确认，客户档案已建立');
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  const handleUpdateStatus = async (status: LeadStatus) => {
    if (!selectedLead) return;
    try {
      await updating(selectedLead.id, { status });
      setSelectedLead((prev) => (prev ? { ...prev, status } : null));
      const labels: Record<LeadStatus, string> = {
        Following: '跟进中',
        Valid: '有效线索',
        Invalid: '无效线索',
        Appointed: '已预约',
        Converted: '已成交',
      };
      toast.success(`状态已更新为「${labels[status]}」`);
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  const handleConvertToContract = async () => {
    if (!selectedLead) return;
    try {
      const contractId = await convertToContract(selectedLead.id, selectedLead.budget);
      await contractsReload();
      setSelectedLead((prev) =>
        prev ? { ...prev, status: 'Converted', isCustomerCreated: true } : null
      );
      toast.success(`已创建合同草稿 ${contractId}，线索标记为已成交`);
    } catch (e) {
      toast.error(`转化失败：${(e as Error).message}`);
    }
  };

  const handleMarkInvalid = async (lead: LeadRecord) => {
    try {
      await updating(lead.id, { status: 'Invalid' });
      toast.info('已标记为无效');
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  const handleRemove = async (lead: LeadRecord) => {
    try {
      await removing(lead.id);
      if (selectedLead?.id === lead.id) setSelectedLead(null);
      toast.info('已删除');
    } catch (e) {
      toast.error(`删除失败：${(e as Error).message}`);
    }
  };

  const handleCreateLead = async () => {
    if (!newLeadData.name.trim()) {
      toast.error('请填写客户姓名');
      return;
    }
    const score = newLeadData.grade === 'A' ? 80 : newLeadData.grade === 'B' ? 60 : 40;
    try {
      await upsertOne({
        id: uid('lead'),
        name: newLeadData.name.trim(),
        phone: newLeadData.phone,
        source: newLeadData.source,
        grade: newLeadData.grade,
        demand: newLeadData.demand,
        budget: newLeadData.budget,
        initialScore: score,
        status: 'Valid',
      });
      setIsCreateModalOpen(false);
      setNewLeadData(EMPTY_NEW_LEAD);
      toast.success('线索已录入');
    } catch (e) {
      toast.error(`录入失败：${(e as Error).message}`);
    }
  };

  const STATUS_FILTERS: (LeadStatus | 'All')[] = ['All', 'Valid', 'Following', 'Appointed', 'Converted', 'Invalid'];
  const STATUS_FILTER_LABELS: Record<string, string> = {
    All: '全部',
    Valid: '有效线索',
    Following: '跟进中',
    Appointed: '已预约',
    Converted: '已成交',
    Invalid: '无效',
  };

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
            {STATUS_FILTERS.map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                {STATUS_FILTER_LABELS[status]}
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
        {!loaded && (
          <div className="py-16 flex flex-col items-center gap-3 text-slate-400">
            <Loader2 size={24} className="animate-spin text-blue-500" />
            <p className="text-xs">正在加载线索数据...</p>
          </div>
        )}

        {loaded && filteredLeads.length === 0 && (
          <div className="py-16 flex flex-col items-center gap-3 text-slate-400">
            <MessageSquare size={28} />
            <p className="text-sm">暂无线索</p>
            <p className="text-[11px]">从「智能获客」存入线索池后会自动出现在这里</p>
          </div>
        )}

        {filteredLeads.length > 0 && (
          <>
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
                        <SourceBadge source={lead.source as never} />
                      </td>
                      <td className="px-6 py-4">
                        <GradeBadge grade={lead.grade} />
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs text-slate-600 truncate max-w-[150px]">{lead.demand}</p>
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs font-bold text-slate-900">{lead.nextFollowUp || '-'}</p>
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
                              void handleMarkInvalid(lead);
                            }}
                            className="p-2 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors"
                            title="标记为无效"
                          >
                            <XCircle size={16} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemove(lead);
                            }}
                            className="p-2 text-slate-400 hover:bg-red-50 hover:text-red-500 rounded-lg transition-colors"
                            title="删除"
                          >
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
              <p className="text-xs text-slate-400">
                显示 1 到 {filteredLeads.length} 条，共 {items.length} 条线索
              </p>
            </div>
          </>
        )}
      </div>

      {/* Lead Detail Drawer */}
      <AnimatePresence>
        {selectedLead && !isFollowUpModalOpen && !isAppointmentModalOpen && (
          <LeadDetailDrawer
            lead={selectedLead}
            onClose={() => setSelectedLead(null)}
            onOpenFollowUp={() => setIsFollowUpModalOpen(true)}
            onOpenAppointment={() => setIsAppointmentModalOpen(true)}
            onUpdateStatus={handleUpdateStatus}
            onConvertToContract={() => void handleConvertToContract()}
          />
        )}
      </AnimatePresence>

      {/* Follow-up Modal */}
      <AnimatePresence>
        {isFollowUpModalOpen && selectedLead && (
          <FollowUpModal
            lead={selectedLead}
            note={followUpNote}
            setNote={setFollowUpNote}
            nextDate={nextFollowUpDate}
            setNextDate={setNextFollowUpDate}
            updatedGrade={updatedGrade}
            setUpdatedGrade={setUpdatedGrade}
            onClose={() => setIsFollowUpModalOpen(false)}
            onConfirm={() => void handleFollowUp()}
          />
        )}
      </AnimatePresence>

      {/* Appointment Modal */}
      <AnimatePresence>
        {isAppointmentModalOpen && selectedLead && (
          <AppointmentModal
            lead={selectedLead}
            data={appointmentData}
            setData={setAppointmentData}
            onClose={() => setIsAppointmentModalOpen(false)}
            onConfirm={() => void handleConfirmAppointment()}
          />
        )}
      </AnimatePresence>

      {/* Create Lead Modal */}
      <AnimatePresence>
        {isCreateModalOpen && (
          <CreateLeadModal
            data={newLeadData}
            setData={setNewLeadData}
            onClose={() => setIsCreateModalOpen(false)}
            onConfirm={() => void handleCreateLead()}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
