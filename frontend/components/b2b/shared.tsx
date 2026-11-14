/**
 * B端获客工作台 · 公共样式与微组件
 *
 * 六步流水线卡片共用一套视觉语言：
 *   CardHeader（编号徽章 + 标题 + 说明 + 右侧动作）/ EmptyState（统一空态）
 * 颜色语义：violet=①画像  blue=②数据源  sky=③采集  emerald=⑤线索池/入表
 */
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/** 统一卡片容器 */
export const CARD =
  'bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3 min-w-0 shadow-sm';

/** 步骤徽章色调（按流水线阶段） */
type Accent = 'violet' | 'blue' | 'amber' | 'sky' | 'emerald';

const ACCENT_BADGE: Record<Accent, string> = {
  violet: 'bg-violet-100 text-violet-600',
  blue: 'bg-blue-100 text-blue-600',
  amber: 'bg-amber-100 text-amber-600',
  sky: 'bg-sky-100 text-sky-600',
  emerald: 'bg-emerald-100 text-emerald-600',
};

/** 统一卡片头：编号徽章 + 标题 + 一句说明 + 右侧动作区（窄屏自动换行） */
export function CardHeader({
  step, title, desc, accent = 'blue', actions,
}: {
  /** 步骤编号：①②③⑤（与流水线口径一致，⑥入表并入⑤展示） */
  step: string;
  title: string;
  desc: string;
  accent?: Accent;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 flex-wrap">
      <span
        className={cn(
          'w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0',
          ACCENT_BADGE[accent]
        )}
      >
        {step}
      </span>
      <span className="text-sm font-semibold text-slate-800 shrink-0">{title}</span>
      <span className="text-xs font-normal text-slate-400 truncate min-w-0 hidden md:inline" title={desc}>
        {desc}
      </span>
      <div className="flex-1" />
      {actions}
    </div>
  );
}

/** 统一空态：图标 + 主文案 + 可选提示 */
export function EmptyState({
  icon: Icon, title, desc,
}: {
  icon: LucideIcon;
  title: string;
  desc?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 py-10 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
      <Icon size={28} className="text-slate-300" />
      <span className="text-xs font-medium text-slate-500">{title}</span>
      {desc && <span className="text-[11px] text-slate-400 max-w-72 text-center">{desc}</span>}
    </div>
  );
}

/** 小统计格（采集汇总 / 线索池统计共用） */
export function StatCell({
  label, value, tone = 'slate',
}: {
  label: string;
  value: number | string;
  tone?: 'slate' | 'blue' | 'emerald' | 'amber';
}) {
  const tones: Record<string, string> = {
    slate: 'text-slate-800',
    blue: 'text-blue-600',
    emerald: 'text-emerald-600',
    amber: 'text-amber-600',
  };
  return (
    <div className="flex items-baseline gap-1.5">
      <span className={cn('text-base font-bold tabular-nums', tones[tone])}>{value}</span>
      <span className="text-[11px] text-slate-400">{label}</span>
    </div>
  );
}
