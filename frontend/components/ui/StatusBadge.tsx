/**
 * 通用状态徽标 —— 全端唯一渲染实现。
 *
 * 各业务域（排期 / 线索 / 合同 / 采集）只需声明「状态 → { label, className }」映射，
 * 不再各自拼装 span + className，保证徽标尺寸、圆角、字重、边框在全局一致。
 */
import { cn } from '@/lib/utils';

export interface StatusMeta {
  label: string;
  /** 颜色样式（背景 / 文字 / 边框） */
  className: string;
}

export function StatusBadge<T extends string>({
  status,
  meta,
  fallback,
  className,
}: {
  status: T;
  meta: Partial<Record<T, StatusMeta>>;
  /** 未知状态的兜底展示 */
  fallback?: StatusMeta;
  className?: string;
}) {
  const m =
    meta[status] ??
    fallback ??
    { label: status, className: 'bg-slate-50 text-slate-500 border-slate-100' };

  return (
    <span className={cn('px-2 py-0.5 rounded text-[10px] font-bold border', m.className, className)}>
      {m.label}
    </span>
  );
}
