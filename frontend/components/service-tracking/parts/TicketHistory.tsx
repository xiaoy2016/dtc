import { History } from 'lucide-react';
import type { TicketRecord } from '@/store/tickets';
import { ticketStatusLabel } from '@/lib/labels';

/** 服务生命周期时间线，自 TicketDetailDrawer 机械搬移 */
export default function TicketHistory({ ticket }: { ticket: TicketRecord }) {
  return (
    <div>
      <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
        <History size={16} />
        服务生命周期
      </h4>
      <div className="space-y-4">
        {ticket.statusHistory.map((h, i) => (
          <div key={i} className="flex gap-4 relative">
            {i !== ticket.statusHistory.length - 1 && (
              <div className="absolute left-2 top-6 w-0.5 h-full bg-slate-100" />
            )}
            <div className="w-4 h-4 rounded-full bg-slate-200 mt-1 shrink-0 flex items-center justify-center">
              <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs font-bold text-slate-900">{ticketStatusLabel(h.status)}</span>
                <span className="text-[10px] text-slate-400">{h.updatedAt}</span>
              </div>
              <p className="text-xs text-slate-500">{h.notes || '状态更新'}</p>
              <p className="text-[10px] text-slate-400 mt-1">处理人：{h.updatedBy}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
