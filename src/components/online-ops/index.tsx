import { useState, useCallback, useEffect } from 'react';
import { Calendar as CalendarIcon, Lightbulb, BarChart3, Plus, Sparkles, Rocket, Database, CircleDot, Wand2, ListChecks } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ContentPlatform, ScheduleItem, CalendarViewMode } from '../../types';
import { useOnlineOpsStore, todayStr, selectWeekItems } from '@/store/online-ops';
import { useOpsTicketsStore, useOpsTickets, selectTodayTickets } from '@/store/ops-tickets';
import { useNotificationsStore } from '@/store/notifications';
import type { TicketRecord, TicketStatus } from '@/store/tickets';
import { nextTicketStatuses } from '../../../electron/shared/ticket-flow';
import { useSettingsStore } from '@/store/settings';
import { toast } from '@/components/ui/Toast';
import OpsCalendar from './OpsCalendar';
import ContentWorkshop from './ContentWorkshop';
import DataReview from './DataReview';
import ScheduleModal, { type ScheduleFormData } from './parts/ScheduleModal';
import ContentComposerModal from './content/ContentComposerModal';
import PublishModal, { type PublishOutcome } from './publish/PublishModal';
import AiPlanModal from './parts/AiPlanModal';

type TabType = 'calendar' | 'workshop' | 'review';

/** 四步工作流：编排 → 开发 → 发布 → 收集 */
const WORKFLOW_STEPS = [
  { key: 'calendar', label: '编排计划', icon: CalendarIcon, hint: '日历排期 · AI 生成整周' },
  { key: 'workshop', label: '开发内容', icon: Lightbulb, hint: 'AI 创作 · 灵感库' },
  { key: 'calendar', label: '按计划发布', icon: Rocket, hint: '日历中执行任务' },
  { key: 'review', label: '收集数据', icon: Database, hint: '效果录入 · AI 复盘' },
] as const;

const TABS: { id: TabType; label: string; icon: typeof CalendarIcon; desc: string; stepIndex: number }[] = [
  { id: 'calendar', label: '① 编排计划 & 发布', icon: CalendarIcon, desc: '日历排期 → 执行发布', stepIndex: 0 },
  { id: 'workshop', label: '② 开发内容', icon: Lightbulb, desc: 'AI 创作 · 灵感库', stepIndex: 1 },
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
  const ticketLogs = useOnlineOpsStore((s) => s.ticketLogs);
  const addItem = useOnlineOpsStore((s) => s.addItem);
  const updateItem = useOnlineOpsStore((s) => s.updateItem);
  const removeItem = useOnlineOpsStore((s) => s.removeItem);
  const togglePublished = useOnlineOpsStore((s) => s.togglePublished);
  const logTicket = useOnlineOpsStore((s) => s.logTicket);
  const aiConfigured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  /* ---------- 运营工单（按运营计划生成 → 按完成状态推进） ---------- */
  const opsTickets = useOpsTickets();
  const loadOpsTickets = useOpsTicketsStore((s) => s.load);
  const advanceOpsTicket = useOpsTicketsStore((s) => s.advance);
  const createOpsTicket = useOpsTicketsStore((s) => s.createFor);
  const pushNotification = useNotificationsStore((s) => s.push);
  const syncNotifications = useNotificationsStore((s) => s.syncFromTickets);

  useEffect(() => {
    void loadOpsTickets();
  }, [loadOpsTickets]);

  /** 推进工单状态：待处理 → 进行中 → 已完成；完成后同步排期为已发布 */
  const handleAdvanceTicket = useCallback(
    async (item: ScheduleItem | null, ticket: TicketRecord) => {
      // 下一步状态由状态机定义给出，避免这里再写一份流转规则
      const next: TicketStatus =
        nextTicketStatuses(ticket.type, ticket.status).find((s) => s !== 'Terminated') ??
        'Completed';
      try {
        await advanceOpsTicket(ticket.id, next, '我');

        if (next === 'Completed' && ticket.opsStage === 'Publish' && item) {
          updateItem(item.id, { status: 'Published', publishedAt: new Date().toISOString() });
          pushNotification({
            dedupeKey: `done:${ticket.id}`,
            kind: 'workflow',
            title: '工单已完成 · 排期已发布',
            body: `${ticket.customerName} 已完成，效果数据可在「数据复盘」录入`,
            ticketId: ticket.id,
            target: 'marketing',
          });
          toast.success('工单已完成，排期同步为已发布');
        } else {
          toast.success(next === 'Completed' ? '工单已完成' : '工单已开始处理');
        }
      } catch (e) {
        toast.error(`工单推进失败：${(e as Error).message}`);
      }
    },
    [advanceOpsTicket, updateItem, pushNotification]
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

      if (modal.editing) {
        const wasPublished = modal.editing.status === 'Published';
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
          patch.status = 'Planned';
        }

        updateItem(modal.editing.id, patch);
        toast.success('排期已更新');
      } else {
        const metrics = form.markPublished
          ? {
              exposure: Number(form.exposure) || 0,
              clicks: Number(form.clicks) || 0,
              leadsCaptured: Number(form.leadsCaptured) || 0,
            }
          : undefined;

        addItem({
          date: form.date,
          title: form.title.trim(),
          platform: form.platform,
          type: form.type,
          time: form.time,
          ...(form.markPublished
            ? { status: 'Published' as const, ...metrics, publishedAt: new Date().toISOString() }
            : { status: 'Planned' as const }),
        });
        toast.success('已加入排期');
      }
      setModal((m) => ({ ...m, open: false }));
    },
    [modal.editing, addItem, updateItem]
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

  const handleComplete = useCallback(
    (id: string, content: string) => {
      // 保存内容后进入统一投放入口（直投 / 半自动发布包）
      updateItem(id, { content });
      const currentItem = executing;
      setExecuting(null);
      if (currentItem && currentItem.id === id) {
        setPublishing({ ...currentItem, content });
      }
    },
    [updateItem, executing]
  );

  /* ---------- 投放完成回写 ---------- */
  const handlePublishComplete = useCallback(
    (outcome: PublishOutcome) => {
      const currentItem = publishing;
      setPublishing(null);
      if (!currentItem) return;
      updateItem(currentItem.id, {
        status: 'Published',
        publishedAt: new Date().toISOString(),
        ...(outcome.url ? { publishedUrl: outcome.url } : {}),
        ...(outcome.channelAccountId ? { channelAccountId: outcome.channelAccountId } : {}),
      });
      logTicket(currentItem.title, currentItem.platform);
      toast.success(
        outcome.url
          ? '投放完成，作品链接已回填到排期'
          : '投放完成，效果数据可在「数据复盘」中录入'
      );
    },
    [publishing, updateItem, logTicket]
  );

  /* ---------- 工作流进度统计 ---------- */
  const weekItems = selectWeekItems(items);
  const todayTickets = selectTodayTickets(opsTickets, todayStr());
  const plannedCount = weekItems.filter((i) => i.status === 'Planned').length;
  const publishedCount = weekItems.filter((i) => i.status === 'Published').length;
  const withContentCount = weekItems.filter((i) => i.content && i.content.trim()).length;

  /* ---------- 判断当前应该引导用户到哪个阶段 ---------- */
  let currentStep = 0;
  if (publishedCount > 0 && plannedCount === 0) {
    currentStep = 3; // 全发布了 → 收集数据
  } else if (publishedCount > 0 || withContentCount > 0) {
    currentStep = 2; // 有已发布或已写内容 → 发布/收集
  } else if (weekItems.length > 0) {
    currentStep = 1; // 有排期但没内容 → 开发内容
  } else {
    currentStep = 0; // 无排期 → 编排计划
  }

  return (
    <div className="space-y-6 pb-12">
      {/* 页面头部 + 四步工作流进度条 */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-6 text-white shadow-xl">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
          {/* 左侧标题 */}
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
                <Sparkles size={20} className="text-blue-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold flex items-center gap-2">
                  线上运营管理
                  <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-[10px] font-bold rounded border border-blue-400/30 uppercase tracking-wider">
                    智客飞轮
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">按流程走：编排计划 → 开发内容 → 按计划发布 → 收集数据 → AI 反哺下周</p>
              </div>
            </div>

            {/* 四步工作流进度可视化 */}
            <div className="mt-4 flex items-center gap-2">
              {WORKFLOW_STEPS.map((step, idx) => {
                const isActive = idx === currentStep;
                const isDone = idx < currentStep;
                return (
                  <div key={idx} className="flex items-center gap-2 flex-1">
                    <div
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all ${
                        isActive
                          ? 'bg-white/15 ring-2 ring-blue-400/50'
                          : isDone
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-white/5 text-slate-400'
                      }`}
                    >
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                          isActive
                            ? 'bg-blue-500 text-white'
                            : isDone
                              ? 'bg-emerald-500 text-white'
                              : 'bg-white/10 text-slate-400'
                        }`}
                      >
                        {isDone ? (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          idx + 1
                        )}
                      </div>
                      <div className="hidden sm:block">
                        <p className={`text-xs font-bold ${isActive ? 'text-white' : ''}`}>{step.label}</p>
                      </div>
                    </div>
                    {idx < 3 && (
                      <div
                        className={`h-0.5 flex-1 rounded ${
                          idx < currentStep ? 'bg-emerald-500/50' : 'bg-white/10'
                        }`}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* 统计指标 */}
            <div className="mt-4 flex flex-wrap gap-4">
              <div className="flex items-center gap-1.5 text-xs">
                <CircleDot size={12} className="text-blue-400" />
                <span className="text-slate-400">本周排期</span>
                <span className="font-bold text-white">{weekItems.length}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-400">已发布</span>
                <span className="font-bold text-emerald-400">{publishedCount}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-400">待发布</span>
                <span className="font-bold text-amber-400">{plannedCount}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-400">内容就绪</span>
                <span className="font-bold text-violet-400">{withContentCount}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <ListChecks size={12} className="text-amber-400" />
                <span className="text-slate-400">今日工单</span>
                <span className="font-bold text-amber-400">{todayTickets.length}</span>
              </div>
            </div>
          </div>

          {/* 右侧操作按钮 */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => openModal(todayStr())}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-500 transition-all shadow-lg shadow-blue-500/30"
            >
              <Plus size={16} />
              添加任务
            </button>
            <button
              onClick={handleAiPlan}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-violet-600 text-white rounded-xl text-sm font-bold hover:bg-violet-500 transition-all shadow-lg shadow-violet-500/30"
            >
              <Wand2 size={16} />
              AI 规划运营任务
            </button>
          </div>
        </div>
      </div>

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
              onDelete={(id) => {
                removeItem(id);
                toast.info('已删除');
              }}
              onToggleStatus={handleToggle}
              ticketLogs={ticketLogs}
              opsTickets={opsTickets}
              onAdvanceTicket={(item, ticket) => void handleAdvanceTicket(item, ticket)}
              onCreateTicket={(item) => void handleCreateTicket(item)}
            />
          )}

          {activeTab === 'workshop' && (
            <ContentWorkshop
              onSchedule={openPreset}
              items={items}
              onExecute={handleExecute}
              onPublish={handlePublish}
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

      <ContentComposerModal
        item={executing}
        onClose={() => setExecuting(null)}
        onSaveDraft={handleSaveDraft}
        onComplete={handleComplete}
      />

      <PublishModal
        item={publishing}
        onComplete={handlePublishComplete}
        onClose={() => setPublishing(null)}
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
