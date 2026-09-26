import { useState, useCallback, useEffect, useRef } from 'react';
import { Calendar as CalendarIcon, ClipboardList, BarChart3 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ContentPlatform, ScheduleItem, CalendarViewMode } from '../../types';
import { useOnlineOpsStore, todayStr, selectWeekItems } from '@/store/online-ops';
import { useOpsTicketsStore, useOpsTickets, selectTodayTickets, selectTicketBySchedule, isTicketDone } from '@/store/ops-tickets';
import { useTicketsStore } from '@/store/tickets';
import { dispatchTicketsForDate } from '@/services/ops-dispatch';
import { bridge } from '@/lib/bridge';
import { useNotificationsStore } from '@/store/notifications';
import type { TicketRecord } from '@/store/tickets';
import { useSettingsStore } from '@/store/settings';
import { toast } from '@/components/ui/Toast';
import OpsCalendar from './OpsCalendar';
import TicketCenter from './TicketCenter';
import DataReview from './DataReview';
import ScheduleModal, { type ScheduleFormData } from './parts/ScheduleModal';
import ConfirmDialog from './parts/ConfirmDialog';
import OpsHeader from './parts/OpsHeader';
import ContentComposerModal from './content/ContentComposerModal';
import PublishModal, { type PublishOutcome } from './publish/PublishModal';
import AiPlanModal from './parts/AiPlanModal';

type TabType = 'calendar' | 'tickets' | 'review';

const TABS: { id: TabType; label: string; icon: typeof CalendarIcon; desc: string; stepIndex: number }[] = [
  { id: 'calendar', label: '① 编排计划 & 发布', icon: CalendarIcon, desc: 'AI 规划 · 日历排期', stepIndex: 0 },
  { id: 'tickets', label: '② 工单', icon: ClipboardList, desc: '收单 → AI 创作 → 投放', stepIndex: 1 },
  { id: 'review', label: '③ 数据复盘', icon: BarChart3, desc: '效果录入 · AI 飞轮', stepIndex: 3 },
];

export default function OnlineOps({
  onNavigateAcquisition,
}: {
  onNavigateAcquisition?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<TabType>('calendar');

  // 组件挂载时从 SQLite 加载数据
  const loadFromDb = useOnlineOpsStore((s) => s.loadFromDb);
  const loaded = useOnlineOpsStore((s) => s.loaded);
  useEffect(() => {
    if (!loaded) {
      void loadFromDb();
    }
  }, [loaded, loadFromDb]);

  const items = useOnlineOpsStore((s) => s.items);
  const addItem = useOnlineOpsStore((s) => s.addItem);
  const updateItem = useOnlineOpsStore((s) => s.updateItem);
  const removeItem = useOnlineOpsStore((s) => s.removeItem);
  const togglePublished = useOnlineOpsStore((s) => s.togglePublished);
  const aiConfigured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  /* ---------- 运营工单（按运营计划生成 → 业务动作驱动闭环） ---------- */
  const opsTickets = useOpsTickets();
  const loadOpsTickets = useOpsTicketsStore((s) => s.load);
  const advanceOpsTicket = useOpsTicketsStore((s) => s.advance);
  const createOpsTicket = useOpsTicketsStore((s) => s.createFor);
  const pushNotification = useNotificationsStore((s) => s.push);
  const syncNotifications = useNotificationsStore((s) => s.syncFromTickets);

  useEffect(() => {
    void loadOpsTickets();
  }, [loadOpsTickets]);

  /**
   * OP-22 按日派单：进入模块 / 跨天时，为「今天到期」且尚无工单的排期自动建单。
   * 未来排期不预建（等到期当天派发），过去排期不自动补建；去重幂等，可安全重入。
   * 注意：派单走底层服务直写 DB，创建的工单必须手动 syncFrom 进工单 store
   *（工单中心是 store 的派生视图），否则要重启应用才可见——数据会「对不上」。
   */
  const lastDispatchDate = useRef('');
  useEffect(() => {
    if (!loaded || !items.length) return;
    const t = todayStr();
    if (lastDispatchDate.current === t) return;
    lastDispatchDate.current = t;
    void dispatchTicketsForDate(items, t)
      .then((result) => {
        for (const ticket of result.created) {
          useTicketsStore.getState().syncFrom(ticket);
        }
        if (result.created.length) {
          syncNotifications(result.created, t);
          toast.info(`今日排期已自动生成 ${result.created.length} 个工单`);
        }
      })
      .catch((e) => console.error('[online-ops] 今日自动派单失败:', e));
  }, [loaded, items, syncNotifications]);

  /** OP-22：排期改期后，级联同步关联未完成工单的到期日与执行时间 */
  const syncLinkedTicketDates = useCallback(async (scheduleId: string, date: string, time?: string) => {
    const linked = useTicketsStore
      .getState()
      .items.filter((t) => t.opsScheduleId === scheduleId && !isTicketDone(t.status));
    for (const t of linked) {
      try {
        await useTicketsStore.getState().update(t.id, {
          dueDate: date,
          executionTime: `${date} ${time || '待定'}`,
        });
      } catch (e) {
        toast.error(`同步工单到期日失败：${(e as Error).message}`);
      }
    }
  }, []);

  /** 工单 → AI 创作：待处理工单同步推进为进行中，再打开创作弹窗 */
  const handleExecuteTicket = useCallback(
    async (item: ScheduleItem, ticket: TicketRecord) => {
      if (ticket.status === 'Pending') {
        try {
          await advanceOpsTicket(ticket.id, 'InProgress', '我', '开始内容创作');
        } catch (e) {
          toast.error(`工单推进失败：${(e as Error).message}`);
        }
      }
      setExecuting(item);
    },
    [advanceOpsTicket]
  );

  /** 为单条排期补建工单（手动添加的排期也纳入待办） */
  const handleCreateTicket = useCallback(
    async (item: ScheduleItem) => {
      try {
        const result = await createOpsTicket([item]);
        if (result.created.length) {
          syncNotifications(result.created, todayStr());
          toast.success('已生成待办工单，到期日与排期日期一致');
        } else {
          toast.info('该排期已有未完成工单，无需重复建单');
        }
      } catch (e) {
        toast.error(`生成工单失败：${(e as Error).message}`);
      }
    },
    [createOpsTicket, syncNotifications]
  );

  const [modal, setModal] = useState<{
    open: boolean;
    date: string;
    editing: ScheduleItem | null;
    initialTitle?: string;
    initialPlatform?: ContentPlatform;
  }>({ open: false, date: todayStr(), editing: null });

  const [executing, setExecuting] = useState<ScheduleItem | null>(null);
  /** 投放中的排期任务（统一投放入口） */
  const [publishing, setPublishing] = useState<ScheduleItem | null>(null);
  /** AI 规划运营任务弹窗 */
  const [aiPlanOpen, setAiPlanOpen] = useState(false);
  /** OP-01：待删除排期（二次确认） */
  const [deletingId, setDeletingId] = useState<string | null>(null);

  /**
   * 确认删除排期：级联清理该排期名下的发布记录（避免投放中心出现
   * 「（排期已删除）」孤儿分组）与未完成运营工单（避免工单提醒已不存在的任务）。
   * 已完结工单与效果数据保留，不随排期删除。
   */
  const confirmDelete = useCallback(
    async (id: string) => {
      setDeletingId(null);
      removeItem(id);
      try {
        await bridge.channel.publishRecordRemoveByItem(id);
      } catch (e) {
        toast.error(`清理发布记录失败：${(e as Error).message}`);
      }
      const openTickets = opsTickets.filter(
        (t) => t.opsScheduleId === id && !isTicketDone(t.status)
      );
      let removed = 0;
      for (const t of openTickets) {
        try {
          await useOpsTicketsStore.getState().remove(t.id);
          removed++;
        } catch (e) {
          toast.error(`删除关联工单失败：${(e as Error).message}`);
          break;
        }
      }
      toast.success(
        removed > 0 ? `已删除排期，并清理 ${removed} 个未完成工单` : '排期已删除'
      );
    },
    [removeItem, opsTickets]
  );

  /* 日历视图状态（提升到此处，AI 规划跨度跟随当前视图维度） */
  const [calendarView, setCalendarView] = useState<CalendarViewMode>('week');
  const [calendarNavOffset, setCalendarNavOffset] = useState(0);

  /** 打开 AI 规划：未配置 AI 时提示去设置 */
  const handleAiPlan = useCallback(() => {
    if (!aiConfigured) {
      toast.error('请先在「设置」中配置 AI 模型后再使用 AI 规划');
      return;
    }
    setAiPlanOpen(true);
  }, [aiConfigured]);

  const openModal = useCallback(
    (date: string, item?: ScheduleItem, preset?: { title?: string; platform?: ContentPlatform }) => {
      setModal({
        open: true,
        date,
        editing: item ?? null,
        initialTitle: preset?.title,
        initialPlatform: preset?.platform,
      });
    },
    []
  );

  /** 从灵感库/AI 生成预设排期入口 —— React 受控方式，不再 DOM 操作 */
  const openPreset = useCallback((platform: ContentPlatform, title: string) => {
    setModal({ open: true, date: todayStr(), editing: null, initialTitle: title, initialPlatform: platform });
  }, []);

  const handleSave = useCallback(
    (form: ScheduleFormData) => {
      if (!form.title.trim()) return;

      const editing = modal.editing;
      if (editing) {
        const wasPublished = editing.status === 'Published';
        const willPublish = form.markPublished;

        const patch: Partial<ScheduleItem> = {
          title: form.title.trim(),
          platform: form.platform,
          type: form.type,
          time: form.time,
          date: form.date,
        };

        if (willPublish && !wasPublished) {
          patch.status = 'Published';
          patch.exposure = Number(form.exposure) || 0;
          patch.clicks = Number(form.clicks) || 0;
          patch.leadsCaptured = Number(form.leadsCaptured) || 0;
          patch.publishedAt = new Date().toISOString();
        } else if (willPublish && wasPublished) {
          patch.exposure = Number(form.exposure) || 0;
          patch.clicks = Number(form.clicks) || 0;
          patch.leadsCaptured = Number(form.leadsCaptured) || 0;
        } else if (!willPublish && wasPublished) {
          // OP-13：撤回时一并清理发布痕迹字段（发布明细真值在 publish_records，不丢历史），
          // 避免再次发布后 publishedAt 语义混乱（展示旧发布时间）
          patch.status = 'Planned';
          patch.publishedAt = undefined;
          patch.exposure = 0;
          patch.clicks = 0;
          patch.leadsCaptured = 0;
        }

        updateItem(editing.id, patch);
        toast.success('排期已更新');

        // OP-22：改期级联同步关联未完成工单的到期日/执行时间，保证工单与排期对应
        if (form.date !== editing.date) {
          void syncLinkedTicketDates(editing.id, form.date, form.time);
        }
        // OP-22：排期改到今天且尚无工单时，自动补建（今天到期才建工单）
        if (form.date === todayStr()) {
          const hasActiveTicket = useTicketsStore
            .getState()
            .items.some(
              (t) => t.opsScheduleId === editing.id && !isTicketDone(t.status)
            );
          if (!hasActiveTicket) {
            void createOpsTicket([{ ...editing, ...patch, id: editing.id }])
              .then((result) => {
                if (result.created.length) {
                  syncNotifications(result.created, todayStr());
                  toast.info('今日排期已同步生成待办工单');
                }
              })
              .catch((e) => toast.error(`生成工单失败：${(e as Error).message}`));
          }
        }
      } else {
        const metrics = form.markPublished
          ? {
              exposure: Number(form.exposure) || 0,
              clicks: Number(form.clicks) || 0,
              leadsCaptured: Number(form.leadsCaptured) || 0,
            }
          : undefined;

        const newItem: Omit<ScheduleItem, 'id'> = {
          date: form.date,
          title: form.title.trim(),
          platform: form.platform,
          type: form.type,
          time: form.time,
          ...(form.markPublished
            ? { status: 'Published' as const, ...metrics }
            : { status: 'Planned' as const }),
        };
        const id = addItem(newItem);
        toast.success('已加入排期');

        // OP-22：今天的排期立即建单；未来排期等到期当天自动派发
        if (form.date === todayStr()) {
          void createOpsTicket([{ ...newItem, id }])
            .then((result) => {
              if (result.created.length) {
                syncNotifications(result.created, todayStr());
                toast.info('今日排期已同步生成待办工单');
              }
            })
            .catch((e) => toast.error(`生成工单失败：${(e as Error).message}`));
        }
      }
      setModal((m) => ({ ...m, open: false }));
    },
    [modal.editing, addItem, updateItem, createOpsTicket, syncNotifications, syncLinkedTicketDates]
  );

  const handleToggle = useCallback(
    (item: ScheduleItem) => {
      if (item.status === 'Planned') {
        openModal(item.date, item);
      } else {
        togglePublished(item.id);
        toast.info('已撤回为待发布');
      }
    },
    [openModal, togglePublished]
  );

  /* ---------- 执行任务 ---------- */
  const handleExecute = useCallback((item: ScheduleItem) => {
    setExecuting(item);
  }, []);

  /** 内容已就绪的任务，从队列直接进入投放（跳过创作器） */
  const handlePublish = useCallback((item: ScheduleItem) => {
    setPublishing(item);
  }, []);

  const handleSaveDraft = useCallback(
    (id: string, content: string) => {
      updateItem(id, { content });
      toast.success('执行内容已保存，关联到该排期');
      setExecuting(null);
    },
    [updateItem]
  );

  /** 应用 AI 标题（文章）：同步排期标题并刷新弹窗内标题，保证投放载荷与所见一致 */
  const handleRename = useCallback(
    (id: string, title: string) => {
      updateItem(id, { title });
      setExecuting((prev) => (prev && prev.id === id ? { ...prev, title } : prev));
      toast.success('已应用为文章标题（同步到排期）');
    },
    [updateItem]
  );

  const handleComplete = useCallback(
    (id: string, content: string) => {
      // 保存内容后进入统一投放入口（直投 / 半自动发布包）
      updateItem(id, { content });
      // 取 store 最新数据（标题可能刚被 AI 标题应用改名），避免陈旧快照带入投放载荷
      const fresh =
        useOnlineOpsStore.getState().items.find((i) => i.id === id) ?? executing;
      setExecuting(null);
      if (fresh && fresh.id === id) {
        setPublishing({ ...fresh, content });
      }
    },
    [updateItem, executing]
  );

  /* ---------- 投放完成回写：工单闭环由投放结果驱动 ---------- */
  const handlePublishComplete = useCallback(
    (outcome: PublishOutcome) => {
      const currentItem = publishing;
      setPublishing(null);
      if (!currentItem) return;
      // v0.3 P04 真值迁移：发布明细只落 publish_records（bridge 三通道，P03/P04 已写库）；
      // schedule_items.status 由主进程按记录聚合推进（publishRecordAdvance 内），渲染层不再手工回写
      const published = outcome.records.find((r) => r.status === 'Published');
      if (!published) {
        // OP-25：无 Published 时按工作流阶段提示——草稿箱待审批 / 待执行，均不闭环工单
        const drafts = outcome.records.filter((r) => r.status === 'DraftSaved').length;
        const pending = outcome.records.filter((r) => r.status === 'Pending').length;
        if (drafts > 0) {
          toast.info(`已存入 ${drafts} 个平台草稿箱，请到「投放中心」审批发布；发布确认后工单自动闭环`);
        } else if (pending > 0) {
          toast.info(`投放已记录：${pending} 个渠道待执行，可在「投放中心」补执行`);
        } else {
          toast.error('本次投放未完成：没有成功发布的渠道，请处理后重新完成投放');
        }
        return;
      }

      // 投放成功 → 关联工单自动闭环（替代旧版手动「完成即发布」的错位推进）
      const ticket = selectTicketBySchedule(opsTickets, currentItem.id);
      if (ticket && !isTicketDone(ticket.status)) {
        void advanceOpsTicket(ticket.id, 'Completed', '我', '投放完成，工单自动闭环')
          .then(() => {
            pushNotification({
              dedupeKey: `done:${ticket.id}`,
              kind: 'workflow',
              title: '工单已完成 · 投放闭环',
              body: `${ticket.customerName} 投放完成，效果数据可在「数据复盘」录入`,
              ticketId: ticket.id,
              target: 'marketing',
            });
            toast.success('投放完成，工单已自动闭环');
          })
          .catch((e: unknown) => toast.error(`工单闭环失败：${(e as Error).message}`));
      } else {
        toast.success('投放完成，作品链接见「投放中心」发布记录');
      }
    },
    [publishing, opsTickets, advanceOpsTicket, pushNotification]
  );

  /* ---------- 工作流进度统计 ---------- */
  const weekItems = selectWeekItems(items);
  const todayTickets = selectTodayTickets(opsTickets, todayStr());
  const plannedCount = weekItems.filter((i) => i.status === 'Planned').length;
  const publishedCount = weekItems.filter((i) => i.status === 'Published').length;
  const withContentCount = weekItems.filter((i) => i.content && i.content.trim()).length;

  /* ---------- 判断当前应该引导用户到哪个阶段（计划 → 工单处理 → 收数据 → 复盘反哺） ---------- */
  const hasOpenTickets = opsTickets.some((t) => !isTicketDone(t.status));
  let currentStep = 0;
  if (publishedCount > 0 && plannedCount === 0) {
    currentStep = 3; // 全发布了 → AI 复盘反哺
  } else if (publishedCount > 0) {
    currentStep = 2; // 有已发布 → 收集数据
  } else if (weekItems.length > 0 || hasOpenTickets) {
    currentStep = 1; // 有排期/工单 → 工单处理（AI 创作 · 投放）
  } else {
    currentStep = 0; // 无排期 → 编排计划
  }

  return (
    <div className="space-y-6 pb-12">
      {/* 页面头部 + 四步工作流进度条（视图下沉至 parts/OpsHeader） */}
      <OpsHeader
        currentStep={currentStep}
        weekCount={weekItems.length}
        publishedCount={publishedCount}
        plannedCount={plannedCount}
        withContentCount={withContentCount}
        todayTicketCount={todayTickets.length}
        onAddTask={() => openModal(todayStr())}
        onAiPlan={handleAiPlan}
      />

      <div className="bg-white p-1.5 rounded-2xl border border-slate-200 flex flex-wrap gap-1 shadow-sm">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 min-w-[130px] flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white shadow-md'
                : 'text-slate-500 hover:bg-slate-50'
            }`}
          >
            <tab.icon size={18} className={activeTab === tab.id ? 'text-blue-400' : 'text-slate-400'} />
            <div className="text-left">
              <p className="text-sm font-bold">{tab.label}</p>
              <p className="text-[10px] text-slate-400">{tab.desc}</p>
            </div>
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
        >
          {activeTab === 'calendar' && (
            <OpsCalendar
              items={items}
              today={todayStr()}
              view={calendarView}
              navOffset={calendarNavOffset}
              onViewChange={setCalendarView}
              onNavOffsetChange={setCalendarNavOffset}
              onSchedule={(date, item) => openModal(date, item)}
              onExecute={handleExecute}
              onDelete={setDeletingId}
              onToggleStatus={handleToggle}
              opsTickets={opsTickets}
              onExecuteTicket={(item, ticket) => void handleExecuteTicket(item, ticket)}
              onPublish={handlePublish}
              onCreateTicket={(item) => void handleCreateTicket(item)}
            />
          )}

          {activeTab === 'tickets' && (
            <TicketCenter
              items={items}
              opsTickets={opsTickets}
              today={todayStr()}
              onExecuteTicket={(item, ticket) => void handleExecuteTicket(item, ticket)}
              onPublish={handlePublish}
              onCreateTicket={(item) => void handleCreateTicket(item)}
              onAiPlan={handleAiPlan}
            />
          )}

          {activeTab === 'review' && (
            <DataReview
              items={items}
              onToggleStatus={handleToggle}
              onNavigateAcquisition={onNavigateAcquisition}
              onSchedule={openPreset}
              onEdit={openModal}
            />
          )}
        </motion.div>
      </AnimatePresence>

      <ScheduleModal
        open={modal.open}
        date={modal.date}
        editing={modal.editing}
        initialTitle={modal.initialTitle}
        initialPlatform={modal.initialPlatform}
        onClose={() => setModal((m) => ({ ...m, open: false, initialTitle: undefined, initialPlatform: undefined }))}
        onSave={handleSave}
      />

      {/* OP-01：删除排期二次确认（级联清理发布记录与未完成工单） */}
      <ConfirmDialog
        open={!!deletingId}
        title="删除这条排期？"
        message="将同时删除该排期的发布记录与未完成工单；已完结工单与效果数据保留。此操作不可撤销。"
        confirmText="删除"
        tone="danger"
        onConfirm={() => deletingId && void confirmDelete(deletingId)}
        onCancel={() => setDeletingId(null)}
      />

      <ContentComposerModal
        item={executing}
        onClose={() => setExecuting(null)}
        onSaveDraft={handleSaveDraft}
        onComplete={handleComplete}
        onRename={handleRename}
      />

      <PublishModal
        item={publishing}
        onComplete={handlePublishComplete}
        onClose={() => setPublishing(null)}
        onEditContent={() => {
          // 发布失败后返回编辑：关掉发布弹窗，打开内容创作弹窗
          const current = publishing;
          setPublishing(null);
          if (current) setExecuting(current);
        }}
      />

      <AiPlanModal
        open={aiPlanOpen}
        items={items}
        planStart={todayStr()}
        planSpan={calendarView}
        onClose={() => setAiPlanOpen(false)}
        onSchedule={(platform, title) => {
          setAiPlanOpen(false);
          openPreset(platform, title);
        }}
      />
    </div>
  );
}
