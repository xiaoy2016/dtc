/**
 * 执行台 · 采集任务表格（任务行可展开查看该任务的采集数据）
 *
 * 列：状态 | 任务（带展开箭头）| 进度 | 开始时间 | 操作（追踪）。
 * 展开行 = 该任务的入库记录子表（内容 + 时间 + 溯源），子分页每页 5。
 * 状态用彩色 pill（执行中蓝 / 完成绿 / 失败红 / 暂停橙）。主分页每页 10。
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ListFilter } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CollectDatasetRecord, CollectRuleSummary, CollectTask } from '../../../../client/shared/contract/collect';
import Pager from './Pager';
import { mainText, timeLabel } from '../utils';

const PAGE_SIZE = 10;
const SUB_PAGE_SIZE = 5;

/** 状态 pill（AntD 后台惯例配色） */
function StatusPill({ status }: { status: CollectTask['status'] }) {
  const map: Record<CollectTask['status'], string> = {
    Running: 'bg-blue-50 text-blue-600',
    Pending: 'bg-slate-100 text-slate-500',
    Paused: 'bg-amber-50 text-amber-600',
    Done: 'bg-emerald-50 text-emerald-600',
    Failed: 'bg-rose-50 text-rose-600',
  };
  const label = status === 'Running' ? '执行中'
    : status === 'Pending' ? '待执行'
    : status === 'Paused' ? '已暂停'
    : status === 'Done' ? '已完成' : '失败';
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-[12px] font-medium whitespace-nowrap ${map[status]}`}>
      {label}
    </span>
  );
}

/** 任务展开后的入库记录子表（子分页每页 5） */
function SubRecords({
  records,
  page,
  onPage,
  onTrace,
}: {
  records: CollectDatasetRecord[];
  page: number;
  onPage: (p: number) => void;
  onTrace: (datasetId: string) => void;
}) {
  const pages = Math.max(1, Math.ceil(records.length / SUB_PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const rows = records.slice(safePage * SUB_PAGE_SIZE, safePage * SUB_PAGE_SIZE + SUB_PAGE_SIZE);
  if (records.length === 0) {
    return (
      <div className="bg-slate-50/70 border-y border-slate-100 px-12 py-3 text-[12px] text-slate-400">
        该任务暂无入库记录（可能全部被去重跳过）
      </div>
    );
  }
  return (
    <div className="bg-slate-50/70 border-y border-slate-100 px-12 py-2">
      <p className="text-[11px] text-slate-400 py-1">入库 {records.length} 条</p>
      <div className="divide-y divide-slate-100">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-3 py-1.5 text-[12px]">
            <span className="text-slate-600 truncate flex-1" title={mainText(r)}>{mainText(r)}</span>
            <span className="text-slate-400 shrink-0 tabular-nums text-[11px]">
              {r.capturedAt.slice(5, 16).replace('T', ' ')}
            </span>
            <button className="text-[12px] text-blue-600 hover:underline whitespace-nowrap shrink-0" onClick={() => onTrace(r.id)}>
              溯源
            </button>
          </div>
        ))}
      </div>
      <Pager page={safePage} pages={pages} total={records.length} onPage={onPage} />
    </div>
  );
}

export default function TaskList({
  tasks,
  records,
  ruleById,
  onTrace,
  onTraceDataset,
}: {
  tasks: CollectTask[];
  records: CollectDatasetRecord[];
  ruleById: Map<string, CollectRuleSummary>;
  /** 追踪 → 执行链抽屉（taskId 入口） */
  onTrace: (taskId: string) => void;
  /** 子记录溯源 → 抽屉（datasetId 入口） */
  onTraceDataset: (datasetId: string) => void;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(tasks.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  useEffect(() => { setPage(safePage); }, [safePage]);

  // 展开/收起 + 子分页
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [subPages, setSubPages] = useState<Record<string, number>>({});
  const toggle = (id: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const subPageOf = (id: string, totalPages: number): number =>
    Math.min(subPages[id] ?? 0, Math.max(0, totalPages - 1));

  // 记录按任务分组（records 为最近 500 条，足够展示近期任务）
  const byTask = useMemo(() => {
    const m = new Map<string, CollectDatasetRecord[]>();
    for (const r of records) {
      const list = m.get(r.taskId) ?? [];
      list.push(r);
      m.set(r.taskId, list);
    }
    return m;
  }, [records]);

  const rows = tasks.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <header className="flex items-center gap-2 px-5 py-3.5 border-b border-slate-100">
        <ListFilter size={16} className="text-blue-500 shrink-0" />
        <h2 className="text-[15px] font-semibold text-slate-800">采集任务</h2>
        <span className="hidden sm:inline text-[13px] text-slate-400">点击任务行展开采集数据 · 追踪查看执行链</span>
        <span className="ml-auto rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-medium text-slate-500 shrink-0">
          共 {tasks.length} 个
        </span>
      </header>
      {tasks.length === 0 ? (
        <div className="py-14 text-center">
          <p className="text-[13px] text-slate-500">还没有采集任务</p>
          <p className="text-[12px] text-slate-400 mt-1.5">对 AI 助手说「采集 xxx」即可发起，进度会实时出现在这里</p>
        </div>
      ) : (
        <div>
          <table className="w-full table-fixed text-[13px]">
            <thead>
              <tr className="text-left text-[12px] font-medium text-slate-500 bg-slate-50/60 border-b border-slate-100">
                <th className="px-5 py-2.5 font-medium w-[92px]">状态</th>
                <th className="px-3 py-2.5 font-medium">任务（点击展开采集数据）</th>
                <th className="px-3 py-2.5 font-medium w-[150px]">进度</th>
                <th className="px-3 py-2.5 font-medium w-[110px]">开始时间</th>
                <th className="px-4 py-2.5 font-medium w-[72px] text-center">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map((t) => {
                const rule = ruleById.get(t.ruleId);
                const pct = t.total > 0 ? Math.min(Math.round((t.done / t.total) * 100), 100) : 0;
                const barColor = t.status === 'Done' ? 'bg-emerald-500'
                  : t.status === 'Failed' ? 'bg-rose-500'
                  : t.status === 'Running' ? 'bg-blue-500' : 'bg-slate-400';
                const list = byTask.get(t.id) ?? [];
                const isOpen = expanded.has(t.id);
                return (
                  <Fragment key={t.id}>
                    <tr className="hover:bg-slate-50/60 transition-colors">
                      <td className="px-5 py-2.5"><StatusPill status={t.status} /></td>
                      <td className="px-3 py-2.5">
                        <button
                          className="flex items-center gap-1.5 w-full text-left min-w-0"
                          onClick={() => toggle(t.id)}
                          title={isOpen ? '收起采集数据' : '展开采集数据'}
                        >
                          <ChevronDown
                            size={14}
                            className={cn('shrink-0 text-slate-400 transition-transform', !isOpen && '-rotate-90')}
                          />
                          <span className="text-slate-800 font-medium truncate">
                            {rule ? rule.name : t.ruleId}
                            {rule && <span className="ml-1.5 text-[11px] text-slate-400 font-normal">v{rule.version}</span>}
                          </span>
                          {list.length > 0 && (
                            <span className="shrink-0 text-[11px] text-slate-400">{list.length} 条</span>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="text-slate-600 tabular-nums text-[13px]">{t.done}/{t.total}</span>
                        <div className="mt-1.5 h-1 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={cn('h-full rounded-full transition-all duration-500', barColor)}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {/* v17.2.3：翻页深度指标，与 zhike_task_status 同源 */}
                        <span className="mt-1 block text-[12px] text-slate-400 tabular-nums" title="采集页数 / 翻页次数">
                          采集 {t.pagesVisited ?? 0} 页 · 翻页 {t.paginates ?? 0} 次
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-500 tabular-nums text-[12px]">{timeLabel(t.createdAt)}</td>
                      <td className="px-4 py-2.5 text-center">
                        <button className="text-[12px] text-blue-600 hover:underline whitespace-nowrap" onClick={() => onTrace(t.id)}>
                          追踪
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={5} className="p-0">
                          <SubRecords
                            records={list}
                            page={subPageOf(t.id, Math.max(1, Math.ceil(list.length / SUB_PAGE_SIZE)))}
                            onPage={(p) => setSubPages((prev) => ({ ...prev, [t.id]: p }))}
                            onTrace={onTraceDataset}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <Pager page={safePage} pages={pages} total={tasks.length} onPage={setPage} />
        </div>
      )}
    </section>
  );
}
