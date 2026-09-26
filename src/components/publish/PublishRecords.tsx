/**
 * 发布记录 —— publish_records 真值聚合展示（v0.3 P04）
 *
 * 一个问题一行（按 scheduleItemId 分组，组内按登记时间倒序），
 * 渠道 chips 三态：Published 绿（点击开作品）/ Failed 红（展示原因）/ Pending 琥珀（补确认入口）。
 * 排期标题经 online-ops store join；空态真实呈现，无 mock。
 */
import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Inbox } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useOnlineOpsStore } from '@/store/online-ops';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import { usePublishRecordsStore } from '@/store/publish-records';
import { PlatformIcon } from '@/components/online-ops/Common';
import ConfirmDialog from '@/components/online-ops/parts/ConfirmDialog';
import { bridge } from '@/lib/bridge';
import { toast } from '@/components/ui/Toast';
import { cn, pad2 } from '@/lib/utils';
import { selectDescriptor } from '@/store/channel-accounts';
import { guideSectionsFor } from '@/components/online-ops/publish/publish-flow';
import PublishPackage from '@/components/online-ops/publish/PublishPackage';
import type { ScheduleItem } from '@/types';
import type { ChannelPlatform, PublishRecord } from '../../../electron/shared/contract';

function fmtTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  } catch {
    return '';
  }
}

interface RecordGroup {
  scheduleItemId: string;
  item?: ScheduleItem;
  title: string;
  date: string;
  records: PublishRecord[];
}

const CHIP_META: Record<PublishRecord['status'], { label: string; cls: string }> = {
  Published: { label: '已发布', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  Failed: { label: '失败', cls: 'bg-rose-50 text-rose-600 border-rose-200' },
  Pending: { label: '待执行', cls: 'bg-slate-50 text-slate-500 border-slate-200' },
  DraftSaved: { label: '草稿箱待发布', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
};

export default function PublishRecords() {
  const items = useOnlineOpsStore((s) => s.items);
  const loaded = useOnlineOpsStore((s) => s.loaded);
  const loadFromDb = useOnlineOpsStore((s) => s.loadFromDb);
  const accountsLoaded = useChannelAccountsStore((s) => s.loaded);
  const loadAccounts = useChannelAccountsStore((s) => s.load);
  const accounts = useChannelAccountsStore((s) => s.accounts);
  const descriptors = useChannelAccountsStore((s) => s.descriptors);
  const recordsLoaded = usePublishRecordsStore((s) => s.loaded);
  const loadRecords = usePublishRecordsStore((s) => s.load);
  const refreshRecords = usePublishRecordsStore((s) => s.refresh);
  const records = usePublishRecordsStore((s) => s.records);
  /** 补确认中的记录（打开对应发布包） */
  const [confirming, setConfirming] = useState<PublishRecord | null>(null);
  /** OP-25：「投放成功才进投放中心」——默认隐藏纯未执行（全 Pending）的记录组 */
  const [showUnexecuted, setShowUnexecuted] = useState(false);
  /** 清空全部发布记录（测试数据清理，二次确认） */
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (!loaded) void loadFromDb();
    if (!accountsLoaded) void loadAccounts();
    if (!recordsLoaded) void loadRecords();
  }, [loaded, loadFromDb, accountsLoaded, loadAccounts, recordsLoaded, loadRecords]);

  const groups = useMemo<RecordGroup[]>(() => {
    const map = new Map<string, RecordGroup>();
    for (const r of records) {
      const g = map.get(r.scheduleItemId) ?? {
        scheduleItemId: r.scheduleItemId,
        item: items.find((i) => i.id === r.scheduleItemId),
        title: '',
        date: '',
        records: [],
      };
      g.item = g.item ?? items.find((i) => i.id === r.scheduleItemId);
      g.title = g.item?.title ?? '（排期已删除）';
      g.date = g.item?.date ?? r.createdAt.slice(0, 10);
      g.records.push(r);
      map.set(r.scheduleItemId, g);
    }
    return Array.from(map.values());
  }, [records, items]);

  /** OP-25：投放成功（DraftSaved/Published/Failed）才进投放中心；纯未执行组默认隐藏 */
  const visibleGroups = useMemo(
    () =>
      showUnexecuted
        ? groups
        : groups.filter((g) => !g.records.every((r) => r.status === 'Pending')),
    [groups, showUnexecuted]
  );
  const hiddenCount = groups.length - visibleGroups.length;

  const openUrl = async (url: string) => {
    try {
      await bridge.shell.openExternal(url);
    } catch {
      // ignore
    }
  };

  /** 补确认弹窗对应的排期任务（记录自身不冗余标题，经 online-ops store join） */
  const confirmingItem = confirming
    ? items.find((i) => i.id === confirming.scheduleItemId)
    : undefined;

  /** Pending 补确认：复用 P03 发布包链路推进记录 */
  const confirmRecord = async (record: PublishRecord, url?: string) => {
    try {
      await bridge.channel.publishRecordAdvance(record.id, {
        status: 'Published',
        publishedAt: new Date().toISOString(),
        ...(url ? { publishedUrl: url } : {}),
      });
      toast.success('发布记录已确认');
      await refreshRecords();
    } catch (e) {
      toast.error(`记录推进失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setConfirming(null);
    }
  };

  /** OP-25：清空全部发布记录（测试数据清理，二次确认后执行） */
  const clearAllRecords = async () => {
    setClearing(true);
    try {
      await bridge.channel.publishRecordClear();
      await refreshRecords();
      toast.success('发布记录已清空');
    } catch (e) {
      toast.error(`清空失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClearing(false);
      setConfirmClearOpen(false);
    }
  };
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900 text-sm mb-4 flex items-center gap-2">
        <ExternalLink size={15} className="text-blue-600" />
        发布记录
        <span className="px-1.5 py-0.5 bg-slate-900 text-white text-[10px] font-bold rounded">
          {visibleGroups.length}
        </span>
        <span className="text-[10px] font-normal text-slate-400">
          {records.length} 条投放明细
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => setShowUnexecuted((v) => !v)}
            className={cn(
              'px-2 h-7 rounded-lg border text-[10px] font-bold transition-all',
              showUnexecuted
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
            )}
            title="显示/隐藏尚未执行投放的登记记录"
          >
            未执行记录{hiddenCount > 0 && !showUnexecuted ? ` (${hiddenCount})` : ''}
          </button>
          <button
            onClick={() => setConfirmClearOpen(true)}
            className="px-2 h-7 rounded-lg border border-slate-200 bg-white text-[10px] font-bold text-slate-400 hover:text-rose-600 hover:border-rose-200 transition-all"
            title="清空全部发布记录（测试数据清理，不可撤销）"
          >
            清空
          </button>
        </span>
      </h3>

      {visibleGroups.length === 0 ? (
        <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
          <Inbox size={20} className="mx-auto text-slate-300 mb-2" />
          <p className="text-xs text-slate-400">暂无发布记录，去「线上运营」排期并多渠道投放</p>
        </div>
      ) : (
        <div className="space-y-2 max-h-[calc(100vh-360px)] overflow-y-auto pr-1">
          {visibleGroups.map((g) => (
            <div
              key={g.scheduleItemId}
              className="p-2.5 rounded-xl border border-slate-100 bg-slate-50/40 hover:border-blue-200 transition-all"
            >
              <div className="flex items-center gap-2.5">
                <PlatformIcon platform={g.item?.platform ?? ''} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-800 truncate">{g.title}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">{g.date}</p>
                </div>
                {/* 渠道 chips（组内按登记时间倒序，即 IPC 返回顺序） */}
                <div className="flex flex-wrap gap-1 justify-end max-w-[60%]">
                  {g.records.map((r) => {
                    const meta = CHIP_META[r.status];
                    const account = accounts.find((a) => a.id === r.channelAccountId);
                    const label =
                      descriptors.find((d) => d.platform === r.platform)?.label ?? r.platform;
                    return (
                      <button
                        key={r.id}
                        title={
                          r.status === 'Failed'
                            ? r.failReason ?? '投放失败'
                            : [
                                label,
                                account?.name,
                                fmtTime(r.publishedAt),
                                r.publishedUrl,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                        }
                        onClick={() => {
                          if (r.status === 'Published' && r.publishedUrl) void openUrl(r.publishedUrl);
                          else if (r.status === 'Pending' || r.status === 'DraftSaved') setConfirming(r);
                        }}
                        className={cn(
                          'inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded border transition-all',
                          meta.cls,
                          (r.status === 'Published' && r.publishedUrl) ||
                            r.status === 'Pending' ||
                            r.status === 'DraftSaved'
                            ? 'hover:opacity-80 cursor-pointer'
                            : 'cursor-default'
                        )}
                      >
                        {label}
                        {r.status === 'Failed' && r.failReason ? '！' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* OP-25：清空发布记录二次确认（测试数据清理） */}
      <ConfirmDialog
        open={confirmClearOpen}
        title="清空全部发布记录？"
        message="将删除所有渠道的投放明细（含草稿箱待发布与已发布），不可撤销。仅建议用于测试数据清理。"
        confirmText="清空"
        tone="danger"
        onConfirm={() => void clearAllRecords()}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Pending 补确认（复用 P03 发布包） */}
      <AnimatePresence>
        {confirming && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setConfirming(null)}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-xl max-h-[88vh] flex flex-col rounded-3xl shadow-2xl border border-slate-100 overflow-hidden relative"
            >
              <button
                onClick={() => setConfirming(null)}
                className="absolute top-3 right-3 p-2 hover:bg-slate-50 rounded-xl text-slate-400 z-10"
              >
                <X size={18} />
              </button>
              <div className="p-5 overflow-y-auto">
                {confirmingItem ? (
                  <PublishPackage
                    item={confirmingItem}
                    publishUrl={
                      selectDescriptor(descriptors, confirming.platform)?.manualEntry.url ?? ''
                    }
                    channelLabel={
                      descriptors.find((d) => d.platform === confirming.platform)?.label
                    }
                    steps={
                      selectDescriptor(descriptors, confirming.platform)?.manualEntry.steps
                    }
                    account={accounts.find((a) => a.id === confirming.channelAccountId) ?? null}
                    sectionsOverride={guideSectionsFor(confirmingItem, confirming.platform)}
                    onConfirm={(url) => void confirmRecord(confirming, url)}
                    onCancel={() => setConfirming(null)}
                  />
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-100 text-xs text-amber-700">
                    该发布记录关联的排期已删除，仅可手工推进：
                    <button
                      onClick={() => void confirmRecord(confirming)}
                      className="ml-2 font-bold underline"
                    >
                      直接确认已发布
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
