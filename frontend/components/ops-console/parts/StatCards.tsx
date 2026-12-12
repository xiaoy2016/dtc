/**
 * 执行台 · 概览统计卡（v20 UI 优化）
 *
 * 执行中 / 累计任务 / 采集记录 / 客户线索。
 * 每卡配图标 + 色块，强化层次；执行中有任务时蓝色脉冲；客户线索卡可点击跳转。
 */
import { Activity, Database, ListChecks, Users, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StatCardProps {
  key: string;
  label: string;
  value: number | string;
  /** 强调色（执行中=蓝脉冲；其余默认） */
  live?: boolean;
  onClick?: () => void;
}

/** 每张卡的图标与色系 */
const CARD_STYLE: Record<string, { icon: LucideIcon; tint: string; valueTint: string }> = {
  active:  { icon: Activity,   tint: 'bg-blue-50 text-blue-600',    valueTint: 'text-blue-600' },
  tasks:   { icon: ListChecks, tint: 'bg-slate-100 text-slate-600', valueTint: 'text-slate-900' },
  records: { icon: Database,   tint: 'bg-violet-50 text-violet-600', valueTint: 'text-slate-900' },
  leads:   { icon: Users,      tint: 'bg-emerald-50 text-emerald-600', valueTint: 'text-emerald-600' },
};

function Card({ card }: { card: StatCardProps }) {
  const style = CARD_STYLE[card.key] ?? { icon: Activity, tint: 'bg-slate-100 text-slate-600', valueTint: 'text-slate-900' };
  const Icon = style.icon;
  return (
    <div
      onClick={card.onClick}
      className={cn(
        'group rounded-xl border border-slate-200 bg-white shadow-sm px-5 py-4',
        'transition-all duration-200',
        card.onClick && 'cursor-pointer hover:border-blue-300 hover:shadow-md hover:-translate-y-0.5',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-slate-500">{card.label}</p>
          <p
            className={cn(
              'mt-2 text-[30px] font-bold leading-none tabular-nums tracking-tight',
              card.live ? style.valueTint : 'text-slate-900',
            )}
          >
            {card.value}
            {card.live && (
              <span className="ml-2 inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse align-middle" />
            )}
          </p>
        </div>
        <div className={cn('shrink-0 rounded-lg p-2.5', style.tint)}>
          <Icon size={19} strokeWidth={1.8} />
        </div>
      </div>
      {card.onClick && (
        <p className="mt-3 text-[13px] text-slate-400 group-hover:text-blue-500 transition-colors">
          点击查看 →
        </p>
      )}
    </div>
  );
}

export default function StatCards({ cards }: { cards: StatCardProps[] }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {cards.map((c) => (
        <Card key={c.key} card={c} />
      ))}
    </div>
  );
}
