import { useState, useMemo, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { useCaptureStore } from '@/store/capture';
import { useLeadsStore, type LeadRecord, type LeadGrade } from '@/store/leads';
import { useContractsStore } from '@/store/contracts';
import { useTicketsStore } from '@/store/tickets';
import type { LeadStatus } from '@/types';
import LeadTable from './parts/LeadTable';
import LeadDetailDrawer from './parts/LeadDetailDrawer';
import DupeReviewPanel from './parts/DupeReviewPanel';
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

    // 仅「跟进中/有效线索」随跟进置回 Following；已预约/已成交不回退
    const resetStatus =
      selectedLead.status === 'Following' || selectedLead.status === 'Valid';

    const patch = {
      ...(resetStatus ? { status: 'Following' as LeadStatus } : {}),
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
    const prevStatus = selectedLead.status;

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
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
      return;
    }

    // 跨模块联动：预约确认 → 自动创建 Appointment 工单。
    // 工单创建失败必须回滚线索状态，否则出现「线索已预约但服务追踪无工单」的断链。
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
      try {
        await updating(selectedLead.id, { status: prevStatus });
      } catch {
        /* 回滚失败时以错误提示为准，避免覆盖真实失败原因 */
      }
      toast.error(
        `服务工单创建失败，已回滚预约状态：${(ticketErr as Error).message}`
      );
      return;
    }

    setIsAppointmentModalOpen(false);
    setSelectedLead(null);
    setAppointmentData(EMPTY_APPOINTMENT);
    toast.success('预约已确认，客户档案已建立');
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
      const result = await upsertOne({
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
      if (result.queued) {
        toast.info(`检测到疑似重复（${result.match?.ruleLevel ?? ''}），已进去重复核队列`);
      } else if (result.autoMerged) {
        toast.success(`与现有线索重复，已自动合并进「${items.find((l) => l.id === result.masterId)?.name ?? '主记录'}」`);
      } else {
        toast.success('线索已录入');
      }
    } catch (e) {
      toast.error(`录入失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* FR-E9 去重复核队列（有待确认记录时展示） */}
      <DupeReviewPanel />

      {/* Toolbar + Leads Table（视图下沉至 parts/LeadTable） */}
      <LeadTable
        loaded={loaded}
        filteredLeads={filteredLeads}
        totalCount={items.length}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        onSelectLead={setSelectedLead}
        onFollowUp={(lead) => {
          setSelectedLead(lead);
          setIsFollowUpModalOpen(true);
        }}
        onAppoint={(lead) => {
          setSelectedLead(lead);
          setIsAppointmentModalOpen(true);
        }}
        onMarkInvalid={(lead) => void handleMarkInvalid(lead)}
        onRemove={(lead) => void handleRemove(lead)}
        onCreate={() => setIsCreateModalOpen(true)}
      />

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
            onReviewQuality={(action) => {
              const reviewing = useLeadsStore.getState().reviewQuality;
              void reviewing(selectedLead.id, { action }).then(() => {
                setSelectedLead(useLeadsStore.getState().items.find((i) => i.id === selectedLead.id) ?? selectedLead);
              });
            }}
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
