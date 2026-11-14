import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, CheckCheck, Trash2, CalendarClock, AlertTriangle } from 'lucide-react';
import { cn, pad2 } from '@/lib/utils';
import {
  useNotificationsStore,
  selectUnreadCount,
  type AppNotification,
} from '@/store/notifications';

const KIND_ICON = {
  'ticket-due': <CalendarClock size={13} className="text-blue-500" />,
  'ticket-overdue': <AlertTriangle size={13} className="text-rose-500" />,
  workflow: <Bell size={13} className="text-violet-500" />,
} as const;

function timeLabel(iso: string): string {
  const d = new Date(iso);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 顶部消息通知中心 —— 推送今日待完成工单 / 逾期工单 / 工作流流转消息
 */
export default function NotificationCenter({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const items = useNotificationsStore((s) => s.items);
  const markRead = useNotificationsStore((s) => s.markRead);
  const markAllRead = useNotificationsStore((s) => s.markAllRead);
  const remove = useNotificationsStore((s) => s.remove);
  const clear = useNotificationsStore((s) => s.clear);

  const unread = selectUnreadCount(items);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const handleClick = (n: AppNotification) => {
    markRead(n.id);
    setOpen(false);
    onNavigate(n.target);
  };

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'relative w-9 h-9 rounded-lg flex items-center justify-center border transition-all',
          open
            ? 'bg-blue-50 border-blue-200 text-blue-600'
            : 'bg-white border-slate-200 text-slate-400 hover:text-slate-700 hover:border-slate-300'
        )}
        title="工单消息通知"
      >
        <Bell size={16} />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 mt-2 w-[360px] max-h-[420px] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-xl z-50 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-slate-900">工单消息</p>
                <p className="text-[11px] text-slate-400">
                  {unread > 0 ? `${unread} 条未读` : '暂无未读消息'}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={markAllRead}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                  title="全部标记已读"
                >
                  <CheckCheck size={14} />
                </button>
                <button
                  onClick={clear}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  title="清空消息"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
              {items.length === 0 && (
                <div className="px-4 py-10 text-center">
                  <p className="text-xs text-slate-400">今日暂无待办工单</p>
                  <p className="text-[11px] text-slate-300 mt-1">
                    AI 规划运营任务后会自动生成待办工单到这里
                  </p>
                </div>
              )}

              {items.map((n) => (
                <button
                  key={n.id}
                  onClick={() => handleClick(n)}
                  className={cn(
                    'w-full px-4 py-3 flex items-start gap-2.5 text-left transition-colors',
                    n.read ? 'bg-white hover:bg-slate-50' : 'bg-blue-50/40 hover:bg-blue-50'
                  )}
                >
                  <span className="mt-0.5">{KIND_ICON[n.kind]}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-bold text-slate-800 truncate">{n.title}</p>
                      {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2 break-all">
                      {n.body}
                    </p>
                    <p className="text-[10px] text-slate-300 mt-1">{timeLabel(n.createdAt)}</p>
                  </div>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
