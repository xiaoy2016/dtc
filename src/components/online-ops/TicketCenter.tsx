/**
 * 工单中心 —— 线上运营的工作主线（OP-20 重构）。
 *
 * 统一工单列表视图：
 *   - 节点状态过滤：全部 / 待处理 / 创作中 / 投放中 / 已完成 / 逾期；
 *     节点链路 = 收单 → 创作 → 投放 → 闭环，行内展示当前节点与全链路进度。
 *     （投放节点由「工单进行中 + 关联排期内容已就绪」推导，与日历/操作按钮口径一致）
 *   - 关键词搜索（标题 + 选题依据）。
 *   - 分页（每页 20 条），工单量大时不再整页平铺。
 *   - 「已完成」过滤下可回看全部历史归档工单，不再仅限当天。
 *
 * OP-21：独立「创作工具」板块（AI 选题助手 / 灵感库）已删除——
 *   AI 标题灵感收编进内容创作弹窗（TitleAssistant），在处理工单的创作节点时调用，
 *   选题 → 排期 → 工单 的主流程由 AI 规划（AiPlanModal）承担。
 *
 * 工作流：AI 规划 → 应用计划按天派发工单 → 收单（待处理）→ AI 创作（创作中）
 *   → 投放（内容就绪）→ 投放完成自动闭环 → 数据复盘反哺下期。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Circle,
  ListTodo,
  Search,
  Send,
  Sparkles,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ContentPlatform, ScheduleItem } from '../../types';
import type { TicketRecord } from '@/store/tickets';
import type { PublishRecord } from '../../../electron/shared/contract';
import { isTicketTerminal } from '../../../electron/shared/ticket-flow';
import { usePublishRecordsStore } from '@/store/publish-records';
import { PlatformIcon } from './Common';
import { PLATFORM_LABEL } from './shared-constants';
import { TicketAction } from './parts/CalendarBadges';

interface TicketCenterProps {
  items: ScheduleItem[];
  opsTickets: TicketRecord[];
  today: string;
  /** 工单 → AI 创作（待处理工单同步推进为进行中） */
  onExecuteTicket: (item: ScheduleItem, ticket: TicketRecord) => void;
  /** 内容已就绪 → 投放 */
  onPublish: (item: ScheduleItem) => void;
  /** 为排期补建工单 */
  onCreateTicket: (item: ScheduleItem) => void;
  /** 空态引导：打开 AI 规划 */
  onAiPlan: () => void;
}

/* ------------------------------ 节点模型（OP-20） ------------------------------ */

/** 工单执行节点：收单（待处理）→ 创作 → 投放 → 闭环（终态） */
type TicketNode = 'pending' | 'create' | 'publish' | 'done';

/** 推导工单当前执行节点（与 TicketAction 的业务动作口径一致） */
function ticketNodeOf(t: TicketRecord, item: ScheduleItem | null): TicketNode {
  if (isTicketTerminal(t.status)) return 'done';
  if (t.status === 'Pending') return 'pending';
  return item?.content?.trim() ? 'publish' : 'create';
}

const NODE_META: Record<TicketNode, { label: string; cls: string; icon: typeof Circle }> = {
  pending: { label: '待处理', cls: 'bg-amber-100 text-amber-700', icon: Circle },
  create: { label: '创作中', cls: 'bg-violet-100 text-violet-700', icon: CircleDot },
  publish: { label: '投放中', cls: 'bg-blue-100 text-blue-700', icon: Send },
  done: { label: '已完成', cls: 'bg-emerald-100 text-emerald-700', icon: CheckCircle2 },
};

type NodeFilter = 'all' | TicketNode | 'overdue';

const FILTER_DEFS: { key: NodeFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待处理' },
  { key: 'create', label: '创作中' },
  { key: 'publish', label: '投放中' },
  { key: 'done', label: '已完成' },
  { key: 'overdue', label: '逾期' },
];

const PIPELINE_STEPS: { key: TicketNode; label: string }[] = [
  { key: 'pending', label: '收单' },
  { key: 'create', label: '创作' },
  { key: 'publish', label: '投放' },
  { key: 'done', label: '闭环' },
];

/** 节点链路进度（当前节点及之前高亮） */
function NodePipeline({ node }: { node: TicketNode }) {
  const idx = PIPELINE_STEPS.findIndex((s) => s.key === node);
  return (
    <span className="inline-flex items-center gap-0.5">
      {PIPELINE_STEPS.map((s, i) => (
        <span key={s.key} className="inline-flex items-center gap-0.5">
          {i > 0 && <span className="text-slate-300">→</span>}
          <span className={i <= idx ? 'font-bold text-slate-600' : 'text-slate-300'}>
            {s.label}
          </span>
        </span>
      ))}
    </span>
  );
}

/** 节点状态徽标（OP-20：工单行内直接展示当前所处节点） */
function NodeBadge({ node }: { node: TicketNode }) {
  const meta = NODE_META[node];
  const Icon = meta.icon;
  return (
    <span className={`px-1.5 py-0.5 rounded font-bold text-[8px] flex items-center gap-0.5 ${meta.cls}`}>
      <Icon size={8} />
      {meta.label}
    </span>
  );
}

/** 单条排期 → 工单行的关联排期索引 */
interface TicketRowMeta {
  ticket: TicketRecord;
  item: ScheduleItem | null;
  node: TicketNode;
  /** 未完成且已过到期日 */
  overdue: boolean;
  /** OP-25：该排期的发布记录（工单「投放」节点展示各渠道执行状态） */
  pubs: PublishRecord[];
}

/** 发布记录状态 → 工单内展示（OP-25：标明哪个节点需要用户参与） */
const PUB_CHIP: Record<PublishRecord['status'], { label: string; cls: string; needUser?: boolean }> = {
  Pending: { label: '排队中', cls: 'bg-slate-100 text-slate-500' },
  DraftSaved: { label: '草稿箱待审批', cls: 'bg-violet-100 text-violet-700', needUser: true },
  Published: { label: '已发布', cls: 'bg-emerald-100 text-emerald-700' },
  Failed: { label: '投放失败', cls: 'bg-rose-100 text-rose-600', needUser: true },
};

const PAGE_SIZE = 20;

function TicketRow({
  row,
  today,
  onExecuteTicket,
  onPublish,
  onCreateTicket,
}: {
  row: TicketRowMeta;
  today: string;
  onExecuteTicket: TicketCenterProps['onExecuteTicket'];
  onPublish: TicketCenterProps['onPublish'];
  onCreateTicket: TicketCenterProps['onCreateTicket'];
}) {
  const { ticket, item, node, overdue } = row;
  const done = node === 'done';
  const dueToday = !done && !overdue && ticket.dueDate === today;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex items-start gap-3 p-4 rounded-xl border transition-all ${
        done
          ? 'border-emerald-100 bg-emerald-50/40'
          : overdue
            ? 'border-rose-200 bg-rose-50/40'
            : dueToday
              ? 'border-amber-200 bg-amber-50/40'
              : node === 'publish'
                ? 'border-blue-200 bg-blue-50/40'
                : node === 'create'
                  ? 'border-violet-200 bg-violet-50/30'
                  : 'border-slate-200 bg-white hover:border-violet-300'
      }`}
    >
      <PlatformIcon platform={item?.platform ?? 'TikTok'} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-bold truncate ${done ? 'text-slate-500' : 'text-slate-800'}`}>
          {ticket.customerName}
        </p>
        <div className="flex items-center flex-wrap gap-2 mt-1 text-[11px]">
          <NodeBadge node={node} />
          {overdue ? (
            <span className="flex items-center gap-0.5 text-rose-500 font-bold">
              <AlertCircle size={10} />
              已逾期（{ticket.dueDate}）
            </span>
          ) : dueToday ? (
            // 今日到期待办：醒目实底标记
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold">
              <CalendarClock size={9} />
              今日到期
            </span>
          ) : (
            ticket.dueDate && !done && (
              <span className="text-slate-400">截止 {ticket.dueDate.slice(5)}</span>
            )
          )}
          {item?.time && (
            <span className="text-slate-400">
              建议 {item.date.slice(5)} {item.time}
            </span>
          )}
        </div>
        <div className="mt-1.5 text-[10px]">
          <NodePipeline node={node} />
        </div>
        {/* OP-25：投放节点展示各渠道执行状态（「需你操作」= 该节点需要用户参与） */}
        {row.pubs.length > 0 && (
          <div className="flex items-center flex-wrap gap-1 mt-1.5">
            {row.pubs.map((p) => {
              const chip = PUB_CHIP[p.status];
              const label = PLATFORM_LABEL[p.platform as ContentPlatform] ?? p.platform;
              return (
                <span
                  key={p.id}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${chip.cls}`}
                  title={p.failReason ?? undefined}
                >
                  {label} · {chip.label}
                  {chip.needUser && <span className="text-amber-600">· 需你操作</span>}
                </span>
              );
            })}
          </div>
        )}
        {ticket.serviceContent && (
          <p className="text-[11px] text-slate-400 mt-1.5 line-clamp-2 whitespace-pre-line leading-4">
            {ticket.serviceContent}
          </p>
        )}
      </div>
      <div className="shrink-0 pt-0.5">
        <TicketAction
          item={item}
          ticket={ticket}
          onExecute={onExecuteTicket}
          onPublish={onPublish}
          onCreate={onCreateTicket}
        />
      </div>
    </motion.div>
  );
}

export default function TicketCenter({
  items,
  opsTickets,
  today,
  onExecuteTicket,
  onPublish,
  onCreateTicket,
  onAiPlan,
}: TicketCenterProps) {
  /* ---------- OP-20：节点过滤 + 搜索 + 分页 ---------- */
  const [filter, setFilter] = useState<NodeFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  /* ---------- OP-25：发布记录（工单「投放」节点展示各渠道执行状态） ---------- */
  const publishRecords = usePublishRecordsStore((s) => s.records);
  const recordsLoaded = usePublishRecordsStore((s) => s.loaded);
  const loadRecords = usePublishRecordsStore((s) => s.load);
  useEffect(() => {
    if (!recordsLoaded) void loadRecords();
  }, [recordsLoaded, loadRecords]);

  /**
   * 排期索引 + 节点/逾期派生（一次计算，过滤与统计共用）。
   * OP-22 按日派单口径：未到期（dueDate > 今天）且未启动的待处理工单不进入
   * 工单中心列表与计数——到期当天自动出现（历史预建的未来工单同样被隐藏，
   * 排期改期同步到期日后会即时归位）；已开始（创作中/投放中）的工单不受影响。
   */
  const allRows = useMemo<TicketRowMeta[]>(
    () =>
      opsTickets
        .filter((t) => {
          if (isTicketTerminal(t.status)) return true;
          if (!t.dueDate) return true;
          if (t.status === 'Pending' && t.dueDate > today) return false;
          return true;
        })
        .map((t) => {
          const item = t.opsScheduleId ? items.find((i) => i.id === t.opsScheduleId) ?? null : null;
          return {
            ticket: t,
            item,
            node: ticketNodeOf(t, item),
            overdue: !isTicketTerminal(t.status) && !!t.dueDate && t.dueDate < today,
            pubs: t.opsScheduleId
              ? publishRecords.filter((p) => p.scheduleItemId === t.opsScheduleId)
              : [],
          };
        }),
    [opsTickets, items, today, publishRecords]
  );

  /** 关键词过滤（标题 + 选题依据） */
  const kw = keyword.trim().toLowerCase();
  const searched = useMemo(() => {
    if (!kw) return allRows;
    return allRows.filter(
      (r) =>
        r.ticket.customerName.toLowerCase().includes(kw) ||
        (r.ticket.serviceContent ?? '').toLowerCase().includes(kw)
    );
  }, [allRows, kw]);

  /** 各节点计数（跟随搜索结果，独立于当前过滤） */
  const counts = useMemo(() => {
    const c: Record<NodeFilter, number> = {
      all: searched.length,
      pending: 0,
      create: 0,
      publish: 0,
      done: 0,
      overdue: 0,
    };
    for (const r of searched) {
      // 逾期工单单独计入「逾期」，不再混入待处理/创作中/投放中（与 OP-19 分类口径一致）
      if (r.overdue) {
        c.overdue++;
        continue;
      }
      c[r.node]++;
    }
    return c;
  }, [searched]);

  /** 当前过滤下的排序列表：未完成按到期日/建议时间升序在前，已完成按更新时间倒序在后 */
  const list = useMemo(() => {
    let rows = searched;
    if (filter !== 'all') {
      // 逾期是独立分类：待处理/创作中/投放中均不含逾期工单，逾期（任意节点）统一进「逾期」
      rows =
        filter === 'overdue'
          ? rows.filter((r) => r.overdue)
          : filter === 'done'
            ? rows.filter((r) => r.node === 'done')
            : rows.filter((r) => r.node === filter && !r.overdue);
    }
    const open = rows
      .filter((r) => r.node !== 'done')
      .sort(
        (a, b) =>
          `${a.ticket.dueDate ?? '9999-12-31'} ${a.ticket.executionTime ?? ''}`.localeCompare(
            `${b.ticket.dueDate ?? '9999-12-31'} ${b.ticket.executionTime ?? ''}`
          )
      );
    const done = rows
      .filter((r) => r.node === 'done')
      .sort((a, b) => b.ticket.updatedAt.localeCompare(a.ticket.updatedAt));
    return [...open, ...done];
  }, [searched, filter]);

  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = list.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // 过滤 / 搜索变化时回到第一页
  useEffect(() => {
    setPage(1);
  }, [filter, keyword]);

  /* ---------- 概览统计（全量口径） ---------- */
  const activeCount = allRows.filter((r) => r.node !== 'done').length;
  const pendingCount = counts.pending;
  /** 今日到期的待处理工单数（逾期不计入） */
  const pendingTodayCount = allRows.filter(
    (r) => r.node === 'pending' && !r.overdue && r.ticket.dueDate === today
  ).length;
  const doneTodayCount = opsTickets.filter(
    (t) => t.status === 'Completed' && t.updatedAt.slice(0, 10) === today
  ).length;

  return (
    <div className="space-y-6">
      {/* 概览条 */}
      <div className="bg-gradient-to-r from-violet-50 via-white to-rose-50 p-5 rounded-2xl border border-violet-100 shadow-sm flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <ListTodo size={16} className="text-violet-600" />
          <span className="text-sm font-bold text-slate-800">工单中心</span>
          <span className="px-1.5 py-0.5 bg-violet-600 text-white text-[10px] font-bold rounded">
            {activeCount}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          收单 → <span className="font-bold text-violet-600">AI 创作</span> →{' '}
          <span className="font-bold text-blue-600">投放</span> → 自动闭环反哺下期规划
        </p>
        <div className="flex items-center gap-4 text-xs ml-auto">
          <span className="text-slate-500">
            待处理 <b className="text-amber-600">{pendingCount}</b>
            {pendingTodayCount > 0 && (
              <span className="text-slate-400">（今日 {pendingTodayCount}）</span>
            )}
          </span>
          <span className="text-slate-500">
            创作中 <b className="text-violet-600">{counts.create}</b>
          </span>
          <span className="text-slate-500">
            投放中 <b className="text-blue-600">{counts.publish}</b>
          </span>
          {counts.overdue > 0 && (
            <span className="text-rose-500 font-bold">逾期 {counts.overdue}</span>
          )}
          <span className="text-slate-500">
            今日完成 <b className="text-emerald-600">{doneTodayCount}</b>
          </span>
        </div>
      </div>

      {/* 工单列表（OP-20：过滤 + 搜索 + 分页） */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* 过滤条 */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_DEFS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                  filter === f.key
                    ? f.key === 'overdue'
                      ? 'bg-rose-500 text-white border-rose-500'
                      : 'bg-slate-900 text-white border-slate-900'
                    : f.key === 'overdue' && counts.overdue > 0
                      ? 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100'
                      : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 hover:text-slate-700'
                }`}
              >
                {f.label}
                <span className={filter === f.key ? 'opacity-80' : 'text-slate-400'}>
                  {' '}
                  {counts[f.key]}
                </span>
              </button>
            ))}
          </div>
          <div className="relative ml-auto">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索标题 / 选题依据…"
              className="w-52 pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-100 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
            />
          </div>
        </div>

        {/* 工单行 */}
        {list.length === 0 ? (
          <p className="text-[11px] text-slate-400 m-5 py-6 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
            {kw || filter !== 'all'
              ? '当前筛选下暂无工单，试试切换节点或清空搜索'
              : '暂无工单，用 AI 规划生成运营计划后会自动派发到这里'}
          </p>
        ) : (
          <div className="p-5 space-y-2.5">
            {pageRows.map((row) => (
              <TicketRow
                key={row.ticket.id}
                row={row}
                today={today}
                onExecuteTicket={onExecuteTicket}
                onPublish={onPublish}
                onCreateTicket={onCreateTicket}
              />
            ))}
          </div>
        )}

        {/* 分页条 */}
        {list.length > 0 && (
          <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              共 {list.length} 条 · 每页 {PAGE_SIZE} 条 · 第 {safePage}/{totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <ChevronLeft size={12} />
                上一页
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                下一页
                <ChevronRight size={12} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 空态引导 */}
      {activeCount === 0 && opsTickets.length === 0 && (
        <div className="bg-white p-8 rounded-2xl border border-dashed border-slate-200 text-center">
          <Sparkles size={28} className="mx-auto text-slate-300 mb-3" />
          <p className="text-sm font-bold text-slate-600">当前没有待办工单</p>
          <p className="text-xs text-slate-400 mt-1">
            用 AI 规划运营任务：填写运营条件生成计划，应用后按天派发工单到这里处理
          </p>
          <button
            onClick={onAiPlan}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 transition-colors shadow-lg shadow-violet-500/20"
          >
            <Sparkles size={15} />
            AI 规划运营任务
          </button>
        </div>
      )}

      {/* OP-21：独立「创作工具」板块已删除——AI 标题灵感收编进内容创作弹窗（工单创作节点内调用） */}
    </div>
  );
}
