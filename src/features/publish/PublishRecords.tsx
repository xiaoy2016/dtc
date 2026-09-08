/**
 * 发布记录 —— 已发布排期任务清单（含作品链接与投放渠道）
 * 数据来自线上运营排期（status = Published），按发布时间倒序。
 */
import { useEffect, useMemo } from 'react';
import { ExternalLink, Inbox } from 'lucide-react';
import { useOnlineOpsStore } from '@/store/online-ops';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import { PlatformIcon } from '@/components/online-ops/Common';
import { PLATFORM_LABEL } from '@/components/online-ops/shared-constants';
import { bridge } from '@/lib/bridge';

function fmtTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export default function PublishRecords() {
  const items = useOnlineOpsStore((s) => s.items);
  const loaded = useOnlineOpsStore((s) => s.loaded);
  const loadFromDb = useOnlineOpsStore((s) => s.loadFromDb);
  const accountsLoaded = useChannelAccountsStore((s) => s.loaded);
  const loadAccounts = useChannelAccountsStore((s) => s.load);
  const accounts = useChannelAccountsStore((s) => s.accounts);

  useEffect(() => {
    if (!loaded) void loadFromDb();
    if (!accountsLoaded) void loadAccounts();
  }, [loaded, loadFromDb, accountsLoaded, loadAccounts]);

  const records = useMemo(
    () =>
      items
        .filter((i) => i.status === 'Published')
        .sort((a, b) => (b.publishedAt ?? b.date).localeCompare(a.publishedAt ?? a.date)),
    [items]
  );

  const openUrl = async (url: string) => {
    try {
      await bridge.shell.openExternal(url);
    } catch {
      // ignore
    }
  };

  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900 text-sm mb-4 flex items-center gap-2">
        <ExternalLink size={15} className="text-blue-600" />
        发布记录
        <span className="px-1.5 py-0.5 bg-slate-900 text-white text-[10px] font-bold rounded">
          {records.length}
        </span>
      </h3>

      {records.length === 0 ? (
        <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
          <Inbox size={20} className="mx-auto text-slate-300 mb-2" />
          <p className="text-xs text-slate-400">暂无发布记录，去「线上运营」排期并投放</p>
        </div>
      ) : (
        <div className="space-y-2 max-h-[calc(100vh-360px)] overflow-y-auto pr-1">
          {records.map((r) => {
            const account = accounts.find((a) => a.id === r.channelAccountId);
            return (
              <div
                key={r.id}
                className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-100 bg-slate-50/40 hover:border-blue-200 transition-all"
              >
                <PlatformIcon platform={r.platform} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-800 truncate">{r.title}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {PLATFORM_LABEL[r.platform]}
                    {account ? ` · ${account.name}` : ''} · {fmtTime(r.publishedAt) || r.date}
                  </p>
                </div>
                {r.publishedUrl && (
                  <button
                    onClick={() => void openUrl(r.publishedUrl as string)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-all shrink-0"
                    title="打开作品链接"
                  >
                    <ExternalLink size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
