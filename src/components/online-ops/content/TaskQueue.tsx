/**
 * 待开发任务队列 —— 内容开发模块
 * 把排期中"待开发内容"的任务按形态（文章 / 视频）分组展示，一键打开对应创作器。
 */
import { useMemo } from 'react';
import { Clock, FileText, ListTodo, Play, Sparkles, Video } from 'lucide-react';
import { motion } from 'motion/react';
import type { ScheduleItem } from '@/types';
import { PlatformIcon } from '../Common';
import { getContentKind, type ContentKind } from './types';

interface TaskQueueProps {
  items: ScheduleItem[];
  onExecute: (item: ScheduleItem) => void;
  /** 内容已就绪的任务，跳过创作器直接进入投放 */
  onPublish?: (item: ScheduleItem) => void;
}

const KIND_META: Record<
  ContentKind,
  { label: string; icon: typeof FileText; accent: string; dot: string; empty: string }
> = {
  article: {
    label: '公众号文章',
    icon: FileText,
    accent: 'text-emerald-600',
    dot: 'bg-emerald-500',
    empty: '暂无待写文章',
  },
  video: {
    label: '短视频脚本',
    icon: Video,
    accent: 'text-violet-600',
    dot: 'bg-violet-500',
    empty: '暂无待拍视频',
  },
};

function sortTasks(list: ScheduleItem[]): ScheduleItem[] {
  return [...list].sort(
    (a, b) =>
      Number(Boolean(a.content?.trim())) - Number(Boolean(b.content?.trim())) ||
      `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`)
  );
}

export default function TaskQueue({ items, onExecute, onPublish }: TaskQueueProps) {
  const planned = useMemo(
    () => items.filter((i) => i.status === 'Planned'),
    [items]
  );

  const groups = useMemo(() => {
    const byKind: Record<ContentKind, ScheduleItem[]> = { article: [], video: [] };
    for (const item of planned) {
      byKind[getContentKind(item)].push(item);
    }
    return {
      article: sortTasks(byKind.article),
      video: sortTasks(byKind.video),
    };
  }, [planned]);

  const total = groups.article.length + groups.video.length;

  if (total === 0) return null;

  const renderTask = (task: ScheduleItem) => {
    const kind = getContentKind(task);
    const ready = Boolean(task.content?.trim());
    return (
      <motion.div
        key={task.id}
        whileHover={{ x: 2 }}
        className={`flex items-center gap-3 p-3 rounded-xl border transition-all ${
          ready
            ? 'border-blue-200 bg-blue-50/40 hover:border-blue-300'
            : kind === 'article'
              ? 'border-amber-200 bg-amber-50/40 hover:border-amber-300'
              : 'border-amber-200 bg-amber-50/40 hover:border-amber-300'
        }`}
      >
        <PlatformIcon platform={task.platform} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-slate-800 truncate">{task.title}</p>
          <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-500">
            <span className="flex items-center gap-1">
              <Clock size={11} />
              {task.date.slice(5)} {task.time || '待定'}
            </span>
            {ready ? (
              <span className="px-1.5 py-0.5 bg-blue-100 text-blue-600 font-bold rounded flex items-center gap-0.5">
                <Sparkles size={9} />
                内容已就绪
              </span>
            ) : (
              <span className="px-1.5 py-0.5 bg-amber-100 text-amber-600 font-bold rounded">
                {kind === 'article' ? '待写文章' : '待写脚本'}
              </span>
            )}
          </div>
        </div>
        <button
          onClick={() => (ready && onPublish ? onPublish(task) : onExecute(task))}
          className={`shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold text-white transition-all shadow-sm ${
            ready
              ? 'bg-blue-600 hover:bg-blue-700 shadow-blue-500/20'
              : kind === 'article'
                ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'
                : 'bg-violet-600 hover:bg-violet-700 shadow-violet-500/20'
          }`}
        >
          {ready ? <Play size={13} /> : <Sparkles size={13} />}
          {ready ? '完成发布' : kind === 'article' ? 'AI 写文章' : 'AI 写脚本'}
        </button>
      </motion.div>
    );
  };

  return (
    <div className="bg-gradient-to-r from-violet-50 to-rose-50 p-5 rounded-2xl border border-violet-100 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
          <ListTodo size={16} className="text-violet-600" />
          待开发任务队列
          <span className="px-1.5 py-0.5 bg-violet-600 text-white text-[10px] font-bold rounded">
            {total}
          </span>
        </h3>
        <p className="text-xs text-slate-500">公众号写文章 · 抖音/视频号写视频脚本</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(Object.keys(KIND_META) as ContentKind[]).map((kind) => {
          const meta = KIND_META[kind];
          const list = groups[kind];
          return (
            <div key={kind} className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                <meta.icon size={13} className={meta.accent} />
                {meta.label}
                <span className="text-slate-400">（{list.length}）</span>
              </div>
              {list.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-3 px-3 rounded-xl border border-dashed border-slate-200 bg-white/50">
                  {meta.empty}
                </p>
              ) : (
                <div className="space-y-2">{list.map(renderTask)}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
