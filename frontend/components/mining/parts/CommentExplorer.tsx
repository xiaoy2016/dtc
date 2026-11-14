/**
 * 评论浏览主视图（doc5 独立模块核心）
 * 筛选工具条（平台/阶段/关键词/最低分/排序/仅看值得回复）+ 线索卡片列表。
 * mode 仅影响默认筛选侧重：reply = 功能1（待回复优先）；demand = 功能2（需求与证据）。
 * 筛选在客户端完成，不写 store.filter——与执行流标签页互不串扰。
 */
import { useEffect, useMemo, useState } from 'react';
import { Search, ArrowUpDown, Sparkles, Loader2 } from 'lucide-react';
import { useMiningStore, type CommentLeadStage } from '@/store/mining';
import { PUBLIC_PLATFORM_LABELS, COMMENT_STAGE_META } from '@/lib/labels';
import { cn } from '@/lib/utils';
import LeadCard from './LeadCard';

type SortKey = 'score' | 'time';

export default function CommentExplorer({ mode }: { mode: 'reply' | 'demand' }) {
  const { items, loaded, load, suggestRepliesFor } = useMiningStore();
  const [platform, setPlatform] = useState<string | null>(null);
  const [stage, setStage] = useState<CommentLeadStage | 'All' | 'Replyable'>(
    mode === 'reply' ? 'Replyable' : 'All'
  );
  const [keyword, setKeyword] = useState('');
  const [minScore, setMinScore] = useState(0);
  const [sort, setSort] = useState<SortKey>(mode === 'reply' ? 'score' : 'time');
  const [batchRunning, setBatchRunning] = useState(false);

  // 挂载加载全量（不带 stage 过滤，客户端筛）；已有数据则跳过
  useEffect(() => {
    if (!loaded) void load({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const platforms = useMemo(() => {
    const set = new Set(items.map((i) => i.platform));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filtered = useMemo(() => {
    let list = items;
    if (platform) list = list.filter((i) => i.platform === platform);
    if (stage === 'Replyable') {
      list = list.filter(
        (i) => i.intentScore >= 55 && (i.stage === 'New' || i.stage === 'Replied')
      );
    } else if (stage !== 'All') {
      list = list.filter((i) => i.stage === stage);
    }
    if (minScore > 0) list = list.filter((i) => i.intentScore >= minScore);
    const kw = keyword.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (i) =>
          i.authorName.toLowerCase().includes(kw) ||
          i.commentText.toLowerCase().includes(kw) ||
          i.summary.toLowerCase().includes(kw)
      );
    }
    return [...list].sort((a, b) =>
      sort === 'score'
        ? b.intentScore - a.intentScore || b.lastSeenAt.localeCompare(a.lastSeenAt)
        : b.lastSeenAt.localeCompare(a.lastSeenAt)
    );
  }, [items, platform, stage, keyword, minScore, sort]);

  /** 批量匹配目标：当前筛选下待处理且 ≥55 分的评论（store 内有并发守卫，逐条顺序执行） */
  const batchTargets = useMemo(
    () => filtered.filter((i) => i.stage === 'New' && i.intentScore >= 55),
    [filtered]
  );

  const handleBatch = async () => {
    setBatchRunning(true);
    for (const lead of batchTargets) {
      await suggestRepliesFor(lead);
    }
    setBatchRunning(false);
  };

  const stageTabs: Array<CommentLeadStage | 'All' | 'Replyable'> = [
    'All', 'Replyable', 'New', 'Replied', 'Messaged', 'Contacted', 'Imported',
  ];
  const stageLabel = (s: CommentLeadStage | 'All' | 'Replyable'): string =>
    s === 'All' ? '全部' : s === 'Replyable' ? '值得回复' : COMMENT_STAGE_META[s]?.label ?? s;

  return (
    <div className="flex flex-col gap-3">
      {/* 筛选工具条 */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          {stageTabs.map((s) => (
            <button
              key={s}
              onClick={() => setStage(s)}
              className={cn(
                'px-3 py-1 rounded-full text-xs border transition-all',
                stage === s
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
              )}
            >
              {stageLabel(s)}
            </button>
          ))}
          <div className="flex-1" />
          {mode === 'reply' && (
            <button
              onClick={() => void handleBatch()}
              disabled={batchRunning}
              title="对当前筛选下待处理的高意向评论逐条 AI 匹配回复"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-cyan-600 text-white hover:bg-cyan-700 disabled:opacity-50"
            >
              {batchRunning ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              批量匹配待回复（{batchTargets.length}）
            </button>
          )}
          <button
            onClick={() => setSort((v) => (v === 'score' ? 'time' : 'score'))}
            title="切换排序"
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border border-slate-200 text-slate-500 hover:border-slate-400"
          >
            <ArrowUpDown size={12} />
            {sort === 'score' ? '按评分' : '按时间'}
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setPlatform(null)}
            className={cn(
              'px-3 py-1 rounded-full text-xs border transition-all',
              platform === null
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
            )}
          >
            全部平台
          </button>
          {platforms.map((p) => (
            <button
              key={p}
              onClick={() => setPlatform(p === platform ? null : p)}
              className={cn(
                'px-3 py-1 rounded-full text-xs border transition-all',
                platform === p
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
              )}
            >
              {PUBLIC_PLATFORM_LABELS[p] ?? p}
            </button>
          ))}
          <div className="flex-1" />
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            最低分
            <select
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="px-2 py-1 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-blue-400"
            >
              <option value={0}>不限</option>
              <option value={55}>55</option>
              <option value={75}>75</option>
            </select>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <Search size={14} className="text-slate-400" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索作者 / 评论 / 摘要"
            className="flex-1 text-sm px-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-blue-400"
          />
        </div>
      </div>

      {/* 列表 */}
      {!loaded && <div className="text-sm text-slate-400 py-8 text-center">加载中…</div>}
      {loaded && filtered.length === 0 && (
        <div className="text-sm text-slate-400 py-12 text-center border border-dashed border-slate-200 rounded-xl">
          {stage === 'Replyable'
            ? '没有待回复的高意向评论——放宽筛选，或点击上方「开始挖掘」采集新评论'
            : mode === 'reply'
              ? '暂无评论线索——点击上方「开始挖掘」，AI 自动采集评论区并生成话术'
              : '暂无线索——巡航挖掘或截图分析产出的意向评论会出现在这里'}
        </div>
      )}
      {filtered.map((lead) => (
        <LeadCard key={lead.id} lead={lead} />
      ))}
    </div>
  );
}
