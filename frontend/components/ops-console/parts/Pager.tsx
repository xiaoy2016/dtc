/**
 * 执行台 · 标准分页器（数字页码，共 N 条）
 *
 * < [1] [2] [3] > 经典后台分页制式；单页时仅显示条数不显示页码。
 */
import { cn } from '@/lib/utils';

const btnBase = 'min-w-[28px] h-7 px-1.5 rounded text-[12px] transition-colors';

export default function Pager({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const nav = 'px-2 h-7 rounded text-[12px] text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100">
      <span className="text-[12px] text-slate-500">共 {total} 条</span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <button className={nav} disabled={page === 0} onClick={() => onPage(page - 1)}>上一页</button>
          {Array.from({ length: Math.min(pages, 7) }, (_, i) => {
            // 页码多时保持当前页可见（简单窗口：前 7 页 / 尾部对齐）
            const p = pages <= 7 ? i : Math.max(0, Math.min(page - 3, pages - 7)) + i;
            return (
              <button
                key={p}
                onClick={() => onPage(p)}
                className={cn(
                  btnBase,
                  p === page ? 'bg-blue-600 text-white font-medium' : 'text-slate-600 hover:bg-slate-100',
                )}
              >
                {p + 1}
              </button>
            );
          })}
          <button className={nav} disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>下一页</button>
        </div>
      )}
    </div>
  );
}
