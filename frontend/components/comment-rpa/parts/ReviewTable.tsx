/**
 * 评论复核表：按「内容（视频）→ 评论」两级分组 + 批量通过/忽略 + 命中原因可解释
 *
 * 采集逻辑的正确呈现：先看采集了哪个视频，再看该视频下有哪些评论。
 * 每组头显示内容标题（缺失回退显示 URL）与该组评论数，可折叠展开。
 * 合规"人在回路"落点：本地规则只做初筛排序，是否转线索由人工勾选决定。
 */
import { useEffect, useMemo, useState } from 'react';
import { useRpaStore } from '@/store/comment-rpa';
import type { RpaIntentGrade, GradedComment } from '../../../../client/shared/contract';
import { Check, X, Search, Trash2, ChevronDown, ChevronRight, Video } from 'lucide-react';
import GradeBadge from './GradeBadge';

const GRADE_FILTERS: Array<{ key: RpaIntentGrade | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'high', label: '高意向' },
  { key: 'medium', label: '中意向' },
  { key: 'low', label: '低意向' },
  { key: 'irrelevant', label: '无关' },
];

const STATUS_LABEL: Record<GradedComment['reviewStatus'], string> = {
  pending: '待复核',
  approved: '已通过',
  ignored: '已忽略',
};

/** 按 contentRef（缺失回退 sourceUrl）分组，保持 capturedAt 倒序（查询已排好） */
function groupByContent(comments: GradedComment[]): Array<{ key: string; title: string; url: string; comments: GradedComment[] }> {
  const map = new Map<string, GradedComment[]>();
  for (const c of comments) {
    const key = c.contentRef || c.sourceUrl || '';
    const arr = map.get(key) ?? [];
    arr.push(c);
    map.set(key, arr);
  }
  return [...map.entries()].map(([key, list]) => ({
    key,
    title: list[0]?.contentTitle?.trim() || key || '（未知内容）',
    url: list[0]?.sourceUrl ?? '',
    comments: list,
  }));
}

export default function ReviewTable() {
  const comments = useRpaStore((s) => s.comments);
  const selected = useRpaStore((s) => s.selected);
  const loading = useRpaStore((s) => s.loading);
  const loadComments = useRpaStore((s) => s.loadComments);
  const toggleSelect = useRpaStore((s) => s.toggleSelect);
  const selectAllVisible = useRpaStore((s) => s.selectAllVisible);
  const clearSelect = useRpaStore((s) => s.clearSelect);
  const approve = useRpaStore((s) => s.approve);
  const ignore = useRpaStore((s) => s.ignore);
  const purge = useRpaStore((s) => s.purge);

  const [grade, setGrade] = useState<RpaIntentGrade | 'all'>('high');
  const [keyword, setKeyword] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  useEffect(() => {
    void loadComments(grade === 'all' ? {} : { grade });
  }, [grade, loadComments]);

  const groups = useMemo(() => groupByContent(comments), [comments]);

  const doSearch = () => {
    void loadComments({ ...(grade === 'all' ? {} : { grade }), keyword: keyword.trim() || undefined });
  };

  const toggleCollapse = (key: string) => {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key); else next.add(key);
    setCollapsed(next);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-slate-100">
        <h2 className="text-sm font-semibold text-slate-800 mr-2">评论复核</h2>
        <span className="text-[11px] text-slate-400">按采集的视频分组</span>
        <div className="flex gap-1">
          {GRADE_FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setGrade(f.key)}
              className={`px-2.5 py-1 rounded-md text-[11px] ${grade === f.key ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 ml-auto">
          <div className="relative">
            <Search size={13} className="absolute left-2 top-2 text-slate-400" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') doSearch(); }}
              placeholder="搜索作者/内容"
              className="h-8 pl-7 pr-2 rounded-lg border border-slate-200 text-[12px] w-40"
            />
          </div>
          <button onClick={doSearch} className="h-8 px-3 rounded-lg bg-slate-100 text-[12px] text-slate-700 hover:bg-slate-200">查询</button>
          <button onClick={() => void purge()} title="按留存期清理（合规）" className="h-8 px-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-rose-600">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* 批量操作条 */}
      <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border-b border-slate-100 text-[12px]">
        <button onClick={selectAllVisible} className="text-blue-600 hover:underline">全选待复核</button>
        <button onClick={clearSelect} className="text-slate-500 hover:underline">取消选择</button>
        <span className="text-slate-400">已选 {selected.size} 条</span>
        <div className="ml-auto flex gap-2">
          <button onClick={() => void approve()} className="inline-flex items-center gap-1 h-7 px-3 rounded-md bg-emerald-600 text-white text-[11px] hover:bg-emerald-700">
            <Check size={12} /> 通过并转线索
          </button>
          <button onClick={() => void ignore()} className="inline-flex items-center gap-1 h-7 px-3 rounded-md bg-slate-200 text-slate-700 text-[11px] hover:bg-slate-300">
            <X size={12} /> 忽略
          </button>
        </div>
      </div>

      {/* 分组列表：内容（视频）→ 该视频下的评论 */}
      <div className="overflow-x-auto">
        {groups.map((g) => {
          const isCollapsed = collapsed.has(g.key);
          const highCount = g.comments.filter((c) => c.grade === 'high').length;
          return (
            <div key={g.key} className="border-b border-slate-100 last:border-b-0">
              {/* 组头：采集了哪个视频 */}
              <button
                onClick={() => toggleCollapse(g.key)}
                className="w-full flex items-center gap-2 px-3 py-2 bg-slate-50/80 hover:bg-slate-100 text-left"
              >
                {isCollapsed ? <ChevronRight size={14} className="text-slate-400 shrink-0" /> : <ChevronDown size={14} className="text-slate-400 shrink-0" />}
                <Video size={14} className="text-blue-500 shrink-0" />
                <span className="text-[12px] font-medium text-slate-700 truncate max-w-[480px]" title={g.url}>
                  {g.title}
                </span>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">
                  {g.comments.length} 条评论{highCount > 0 && ` · 高意向 ${highCount}`}
                </span>
              </button>

              {/* 组内评论行 */}
              {!isCollapsed && (
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-50">
                      <th className="px-3 py-1.5 w-8"></th>
                      <th className="px-2 py-1.5 font-normal">分级</th>
                      <th className="px-2 py-1.5 font-normal">作者</th>
                      <th className="px-2 py-1.5 font-normal">评论内容</th>
                      <th className="px-2 py-1.5 font-normal">命中依据</th>
                      <th className="px-2 py-1.5 font-normal">平台/时间</th>
                      <th className="px-2 py-1.5 font-normal">状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.comments.map((c) => (
                      <tr key={c.id} className="border-b border-slate-50 hover:bg-slate-50/60 align-top">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selected.has(c.id)}
                            disabled={c.reviewStatus !== 'pending'}
                            onChange={() => toggleSelect(c.id)}
                          />
                        </td>
                        <td className="px-2 py-2"><GradeBadge grade={c.grade} score={c.score} /></td>
                        <td className="px-2 py-2 font-medium text-slate-700 whitespace-nowrap">{c.authorName}</td>
                        <td className="px-2 py-2 text-slate-600 max-w-[360px]">{c.commentText}</td>
                        <td className="px-2 py-2 text-[11px] text-slate-500 max-w-[220px]">{c.hitReasons.join('；') || '—'}</td>
                        <td className="px-2 py-2 text-[11px] text-slate-400 whitespace-nowrap">
                          <div>{c.platform}</div>
                          <div>{c.capturedAt.slice(0, 16).replace('T', ' ')}</div>
                        </td>
                        <td className="px-2 py-2">
                          <span className={`text-[11px] ${c.reviewStatus === 'pending' ? 'text-amber-600' : 'text-slate-400'}`}>
                            {STATUS_LABEL[c.reviewStatus]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          );
        })}
        {comments.length === 0 && !loading && (
          <div className="py-12 text-center text-[12px] text-slate-400">
            暂无评论。启动采集作业后，评论会按所属视频分组出现在这里。
          </div>
        )}
      </div>
    </div>
  );
}
