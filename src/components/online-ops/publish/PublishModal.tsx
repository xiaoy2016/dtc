/**
 * 统一投放弹窗 —— 排期任务发布到渠道的入口
 *
 * 按账号投放模式自动分流：
 * - api（L1 公众号等）→ 主进程直投，回填作品链接
 * - semi-auto / 未选账号 → 半自动发布包（PublishPackage，manualEntry 驱动指引）
 * 渠道标签 / 分级 / 直投能力均来自主进程 descriptor（注册表镜像）。
 */
import { useEffect, useMemo, useState } from 'react';
import { Loader2, Rocket, Send, X, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ScheduleItem } from '@/types';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import {
  useChannelAccountsStore,
  selectAccountsByPlatform,
  selectDescriptor,
} from '@/store/channel-accounts';
import { MODE_LABEL, toChannelPlatform } from '@/services/publish/registry';
import { PlatformIcon } from '../Common';
import { PLATFORM_LABEL } from '../shared-constants';
import { getContentKind } from '../content/types';
import { directPublish, isDirectPublishable } from './publish-flow';
import PublishPackage from './PublishPackage';
import type { ChannelAccount } from '../../../../electron/shared/contract';

export interface PublishOutcome {
  url?: string;
  channelAccountId?: string;
}

interface PublishModalProps {
  item: ScheduleItem | null;
  /** 投放完成（直投成功 / 发布包确认），由上层回写排期状态 */
  onComplete: (outcome: PublishOutcome) => void;
  onClose: () => void;
}

export default function PublishModal({ item, onComplete, onClose }: PublishModalProps) {
  const { accounts, descriptors, loaded, load } = useChannelAccountsStore();
  const [accountId, setAccountId] = useState<string>('');
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  const channelPlatform = item ? toChannelPlatform(item.platform) : null;
  const matched = useMemo(
    () => (channelPlatform ? selectAccountsByPlatform(accounts, channelPlatform) : []),
    [accounts, channelPlatform]
  );

  // 默认选中第一个 api 模式账号（优先直投）；'none' 表示用户主动选择不指定账号
  useEffect(() => {
    if (matched.length && !accountId) {
      const apiFirst = matched.find((a) => a.mode === 'api') ?? matched[0];
      setAccountId(apiFirst.id);
    }
  }, [matched, accountId]);

  const selected = matched.find((a) => a.id === accountId) ?? null;

  if (!item || !channelPlatform) return null;
  const meta = selectDescriptor(descriptors, channelPlatform);
  if (!meta) return null;
  const kind = getContentKind(item);
  /** 走直投路径：账号为 api 模式且该渠道已支持 API 直投 */
  const direct = isDirectPublishable(selected) && meta.capabilities.apiPublish;

  /* ---------- 直投执行 ---------- */
  const onDirectPublish = async () => {
    if (!selected) return;
    setPublishing(true);
    try {
      const result = await directPublish(selected, item);
      if (result.ok) {
        toast.success(result.message);
        onComplete({ url: result.url, channelAccountId: selected.id });
      } else {
        toast.error(result.message);
      }
    } catch (e) {
      toast.error(`直投失败：${(e as Error).message}`);
    } finally {
      setPublishing(false);
    }
  };

  /* ---------- 发布包确认 ---------- */
  const onPackageConfirm = (url?: string) => {
    onComplete({ url, channelAccountId: selected?.id });
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-white w-full max-w-xl max-h-[88vh] flex flex-col rounded-3xl shadow-2xl border border-slate-100 overflow-hidden"
        >
          {/* 头部 */}
          <div className="p-5 border-b border-slate-50 flex justify-between items-start bg-slate-50/50 shrink-0">
            <div>
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Rocket size={15} className="text-blue-600" />
                投放 · {meta.label}
                <span
                  className={cn(
                    'px-1.5 py-0.5 text-[10px] font-bold rounded border',
                    meta.tier === 'L1'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : meta.tier === 'L2'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                  )}
                >
                  {meta.tier}
                </span>
              </h4>
              <p className="text-sm font-bold text-slate-700 mt-1">{item.title}</p>
              <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                <span className="flex items-center gap-1">
                  <PlatformIcon platform={item.platform} />
                  {PLATFORM_LABEL[item.platform]}
                </span>
                <span>{kind === 'article' ? '图文' : '视频'}</span>
                <span>{item.date}</span>
              </div>
            </div>
            <button onClick={onClose} className="p-2 hover:bg-white rounded-xl text-slate-400">
              <X size={18} />
            </button>
          </div>

          {/* 内容区 */}
          <div className="p-5 overflow-y-auto">
            {/* 账号选择 */}
            <div className="mb-4">
              <p className="text-[11px] font-bold text-slate-400 mb-2">投放账号</p>
              {matched.length === 0 ? (
                <div className="p-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-xs text-slate-400">
                  尚未配置该渠道账号，将使用半自动发布包投放；可到「投放中心」配置
                </div>
              ) : (
                <div className="grid gap-2">
                  {matched.map((a: ChannelAccount) => (
                    <button
                      key={a.id}
                      onClick={() => setAccountId(a.id)}
                      className={cn(
                        'flex items-center gap-3 p-3 rounded-xl border text-left transition-all',
                        accountId === a.id
                          ? 'bg-blue-50/60 border-blue-300 ring-1 ring-blue-200'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      )}
                    >
                      <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                        <Zap size={13} className="text-slate-500" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{a.name}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {MODE_LABEL[a.mode]} ·{' '}
                          {a.status === 'connected'
                            ? '已连接'
                            : a.status === 'expired'
                              ? '凭证失效'
                              : '未验证'}
                        </p>
                      </div>
                      {a.mode === 'api' && (
                        <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold rounded">
                          直投
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 直投路径 */}
            {direct ? (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-100">
                  <p className="text-xs font-bold text-emerald-700">
                    API 直投：系统将直接把内容推送到{meta.label}
                  </p>
                  <p className="text-[11px] text-emerald-600/80 mt-1 leading-4">
                    流程：创建草稿 → 提交发布（平台异步审核）。文章正文将转换为富文本，
                    发布成功后自动回填作品链接。
                  </p>
                </div>
                <button
                  onClick={() => void onDirectPublish()}
                  disabled={publishing}
                  className="w-full inline-flex items-center justify-center gap-2 h-11 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 shadow-lg shadow-blue-500/20 disabled:opacity-60"
                >
                  {publishing ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Send size={15} />
                  )}
                  {publishing ? '直投中…' : '立即直投'}
                </button>
                {publishing && (
                  <p className="text-[11px] text-slate-400 text-center">
                    提交平台审核可能需要十几秒，请勿关闭弹窗
                  </p>
                )}
                <button
                  onClick={() => setAccountId('none')}
                  className="w-full py-1.5 text-xs text-slate-400 hover:text-slate-600"
                >
                  改用半自动发布包
                </button>
              </div>
            ) : (
              <PublishPackage
                item={item}
                publishUrl={meta.manualEntry.url}
                channelLabel={meta.label}
                steps={meta.manualEntry.steps}
                onConfirm={onPackageConfirm}
                onCancel={onClose}
              />
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
