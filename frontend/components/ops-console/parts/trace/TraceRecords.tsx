/**
 * 溯源抽屉 · 采集记录分页列表
 *
 * 显示采集内容主文本（标题字段优先）+ 时间；行内「溯源」可切换到该记录的溯源视角。
 * 分页每页 5，复用标准 Pager。
 */
import { useEffect, useState } from 'react';
import type { CollectDatasetRecord } from '../../../../../client/shared/contract/collect';
import { mainText } from '../../utils';
import Pager from '../Pager';

const PAGE_SIZE = 5;

export default function TraceRecords({
  records,
  onTraceDataset,
}: {
  records: CollectDatasetRecord[];
  /** 点击行 → 切换到该记录的溯源视角 */
  onTraceDataset?: (datasetId: string) => void;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  useEffect(() => { setPage(safePage); }, [safePage]);
  const rows = records.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <p className="px-4 py-2 text-[11px] font-bold text-slate-500 bg-slate-50 border-b border-slate-100">
        采集记录 <span className="font-normal text-slate-400">共 {records.length} 条</span>
      </p>
      <div className="divide-y divide-slate-50">
        {rows.map((r) => (
          <div key={r.id} className="px-4 py-2 flex items-center gap-2 text-[11px]">
            <span className="truncate text-slate-600 flex-1" title={mainText(r)}>
              {mainText(r)}
            </span>
            <span className="text-slate-400 shrink-0 tabular-nums text-[10px]">
              {r.capturedAt.slice(5, 16).replace('T', ' ')}
            </span>
            {onTraceDataset && (
              <button
                className="text-blue-600 hover:underline whitespace-nowrap shrink-0"
                onClick={() => onTraceDataset(r.id)}
              >
                溯源
              </button>
            )}
          </div>
        ))}
      </div>
      <Pager page={safePage} pages={pages} total={records.length} onPage={setPage} />
    </div>
  );
}
