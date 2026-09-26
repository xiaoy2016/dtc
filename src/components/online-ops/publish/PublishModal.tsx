/**
 * 统一投放弹窗（P03 重构）—— 单任务按既定渠道直接投放
 *
 * OP-27：工单/排期创建时已确定投放渠道（item.platform，且 OP-23 已按内容形态校验），
 * 打开弹窗不再弹出「选择渠道」——直接按既定渠道登记发布记录并进入执行；
 * 渠道规划面板（MultiChannelPicker）仅作兜底：既定渠道校验失败（内容形态/渠道不匹配等异常）时展示。
 * OP-28：执行前账号闸门——渠道下存在登录态有效（connected）账号才放行，否则拦截并引导扫码。
 * OP-29：执行极简化——登记后直接打开内置浏览器脚本自动填充内容，用户核对后发送（存草稿箱），
 * 删除多状态执行面板与手动发布包中间页；发布记录真值落 publish_records（P00 三通道），
 * 本弹窗只做登记与状态推进；渠道列表 / 标签 / 能力位全部由主进程 descriptor 驱动，零平台硬编码。
 */
import { useEffect, useRef, useState } from 'react';
import { Bot, CheckCircle2, Edit3, ExternalLink, Loader2, RefreshCw, Rocket, ShieldAlert, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ScheduleItem } from '@/types';
import { toast } from '@/components/ui/Toast';
import { cn, uid } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import {
  useChannelAccountsStore,
  selectAccountsByPlatform,
  selectDescriptor,
} from '@/store/channel-accounts';
import { toChannelPlatform } from '@/services/publish/registry';
import { PlatformIcon } from '../Common';
import { PLATFORM_LABEL } from '../shared-constants';
import { getContentKind } from '../content/types';
import { buildPublishPayload, directPublish, isDirectPublishable, validatePublish } from './publish-flow';
import type { ChannelRun } from './publish-flow';
import MultiChannelPicker from './parts/MultiChannelPicker';
import type { PickerPlan } from './parts/MultiChannelPicker';
import ConfirmDialog from '../parts/ConfirmDialog';
import type {
  ChannelPlatform,
  PublishRecord,
  PublishRecordAdvanceInput,
} from '../../../../electron/shared/contract';

export interface PublishOutcome {
  /** 本次投放的发布记录（真值在 publish_records，含 Pending 半自动待确认） */
  records: PublishRecord[];
}

interface PublishModalProps {
  item: ScheduleItem | null;
  /** 投放完成（直投成功 / 发布包确认 / 用户点完成），由上层消费聚合结果 */
  onComplete: (outcome: PublishOutcome) => void;
  onClose: () => void;
  /** 返回内容编辑（发布失败时用户想改内容） */
  onEditContent?: () => void;
}

export default function PublishModal({ item, onComplete, onClose, onEditContent }: PublishModalProps) {
  const { accounts, descriptors, loaded, load } = useChannelAccountsStore();
  const [step, setStep] = useState<'plan' | 'execute'>('plan');
  const [plans, setPlans] = useState<PickerPlan[]>([]);
  const [runs, setRuns] = useState<ChannelRun[]>([]);
  const [busy, setBusy] = useState(false);
  /** OP-28：投放前置账号闸门——checking 校验中，blocked 拦截（渠道无有效登录态账号） */
  const [gate, setGate] = useState<'idle' | 'checking' | 'blocked'>('idle');
  /** OP-29：脚本自动投放状态——登记后直接打开浏览器填充 → 核对发送（存草稿箱） */
  const [fill, setFill] = useState<{
    state: 'idle' | 'running' | 'ready' | 'sent' | 'failed';
    msg: string;
  }>({ state: 'idle', msg: '' });
  /**
   * OP-24：带「待确认」结束投放的确认弹窗。
   * hooks 必须位于提前 return 之前（弹窗关闭时 item 为 null 会提前 return）。
   */
  const [confirmFinish, setConfirmFinish] = useState<number | null>(null);
  const lastRecordsRef = useRef<PublishRecord[]>([]);
  /** 每个任务只初始化一次默认勾选（等 store 异步就绪后再落） */
  const initializedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  const channelPlatform = item ? toChannelPlatform(item.platform) : null;
  const meta = channelPlatform ? selectDescriptor(descriptors, channelPlatform) : undefined;

  /**
   * OP-28：投放前置账号闸门——渠道下存在 connected 账号才放行；
   * api 模式：凭证状态直接判断，unverified 的直接调 testConnection 验证
   * semi-auto 模式：unverified 的先做 OP-26 登录态深度探测（隐形窗口）
   */
  const runAccountGate = async (): Promise<boolean> => {
    if (!channelPlatform) return false;
    const list = selectAccountsByPlatform(accounts, channelPlatform);
    if (list.some((a) => a.status === 'connected')) return true;

    // 按 mode 分别验证未验证 + 已失效的账号（失效的也要重新试，可能是临时故障）
    const toVerify = list.filter((a) => a.status === 'unverified' || a.status === 'expired');
    for (const a of toVerify) {
      try {
        if (a.mode === 'api') {
          // api 模式：直接调凭证验证
          await bridge.channel.testLogin(a.id);
        } else {
          // semi-auto 模式：浏览器会话深度探测
          await bridge.channel.sessionProbe(a.id);
        }
      } catch {
        /* 探测/验证失败按无效处理，以回读状态为准 */
      }
    }
    if (toVerify.length > 0) await load();
    const fresh = useChannelAccountsStore.getState().accounts;
    return selectAccountsByPlatform(fresh, channelPlatform).some((a) => a.status === 'connected');
  };

  /** OP-27/OP-28：账号闸门通过后按既定渠道自动登记执行；拦截则停在提示页，不登记任何记录 */
  const beginAutoExecute = async () => {
    if (!channelPlatform) return;
    setGate('checking');
    const ok = await runAccountGate();
    if (!ok) {
      setGate('blocked');
      return;
    }
    const fresh = useChannelAccountsStore.getState().accounts;
    const usable = selectAccountsByPlatform(fresh, channelPlatform).filter(
      (a) => a.status === 'connected'
    );
    // 优先选 api 直投账号（全自动，体验最好）；没有则回落半自动
    const preferred = usable.find((a) => a.mode === 'api') ?? usable[0];
    const autoPlans: PickerPlan[] = [{ platform: channelPlatform, accountId: preferred?.id ?? '' }];
    setPlans(autoPlans);
    setGate('idle');
    await startExecute(autoPlans);
  };

  // 任务切换：重置编排状态；OP-27：渠道已定直接执行，OP-28：执行前先过账号闸门
  useEffect(() => {
    if (!item) {
      initializedFor.current = null;
      setGate('idle');
      return;
    }
    if (initializedFor.current === item.id) return;
    if (!loaded || !channelPlatform || !meta) return;
    initializedFor.current = item.id;
    setRuns([]);
    // OP-23：渠道必须声明支持当前内容形态（文章→公众号/小红书，视频→视频渠道）
    const kindSupported = meta.capabilities.contentKinds.includes(getContentKind(item));
    if (validatePublish(item, channelPlatform).ok && kindSupported) {
      // OP-27：工单本来就分好了投放渠道，不再弹出选择——闸门通过后直接进入执行
      void beginAutoExecute();
    } else {
      // 既定渠道校验失败（异常兜底）：留在规划面板展示原因，此时才允许改选其他合规渠道
      setPlans([]);
      setStep('plan');
      setGate('idle');
    }
  }, [item, loaded, channelPlatform, meta, accounts]);

  if (!item || !channelPlatform) return null;
  if (!meta) return null;
  const kind = getContentKind(item);

  const labelOf = (platform: string) =>
    descriptors.find((d) => d.platform === platform)?.label ?? platform;

  const patchRun = (platform: ChannelPlatform, patch: Partial<ChannelRun>) => {
    setRuns((rs) => rs.map((r) => (r.platform === platform ? { ...r, ...patch } : r)));
  };

  /** 直投路径判定：api 模式账号 + 渠道声明 apiPublish */
  const isDirectRun = (run: ChannelRun): boolean => {
    if (!isDirectPublishable(run.account)) return false;
    return selectDescriptor(descriptors, run.platform)?.capabilities.apiPublish === true;
  };

  const advanceRecord = async (recordId: string, patch: PublishRecordAdvanceInput) => {
    await bridge.channel.publishRecordAdvance(recordId, patch);
  };

  /* ---------- 直投执行（单渠道） ---------- */
  const runDirect = async (run: ChannelRun) => {
    if (!run.account) return;
    patchRun(run.platform, { status: 'running', message: undefined });
    try {
      const result = await directPublish(run.account, item);
      if (result.ok) {
        await advanceRecord(run.recordId, {
          status: 'Published',
          publishedAt: new Date().toISOString(),
          ...(result.url ? { publishedUrl: result.url } : {}),
        });
        patchRun(run.platform, { status: 'published', url: result.url, message: result.message });
        toast.success(
          run.platform === 'OfficialAccount' && isDirectRun(run)
            ? `【${labelOf(run.platform)}】已发送到草稿箱`
            : `【${labelOf(run.platform)}】直投成功`
        );
      } else {
        await advanceRecord(run.recordId, { status: 'Failed', failReason: result.message });
        patchRun(run.platform, { status: 'failed', message: result.message });
        toast.error(`【${labelOf(run.platform)}】${result.message}`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await advanceRecord(run.recordId, { status: 'Failed', failReason: msg }).catch(() => {});
      patchRun(run.platform, { status: 'failed', message: msg });
      toast.error(`【${labelOf(run.platform)}】直投失败：${msg}`);
    }
  };

  /* ---------- OP-29：脚本自动投放（打开浏览器 → 自动填充 → 发送存草稿箱） ---------- */
  const runScriptFill = async (run: ChannelRun) => {
    if (!run.account) return;
    setFill({ state: 'running', msg: '正在打开浏览器并自动填充内容…' });
    try {
      // OP-30b：图片由人工维护（投放前在编辑器内手动配图），自动化只负责标题 + 正文 → 保存草稿箱
      const r = await bridge.channel.browserPublishFill(
        run.account.id,
        buildPublishPayload(item, run.account.platform)
      );
      if (r.ok && r.readyToSend) {
        setFill({ state: 'ready', msg: r.message || '内容已自动填充，请在浏览器窗口内核对' });
        toast.success('内容已自动填充，请在浏览器窗口核对后发送');
      } else {
        setFill({ state: 'failed', msg: r.message || '自动填充未完成，可打开发布页手动完成' });
      }
    } catch (e) {
      setFill({ state: 'failed', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const runScriptSend = async (run: ChannelRun) => {
    if (!run.account) return;
    setFill((f) => ({ ...f, msg: '正在触发发送…' }));
    try {
      const r = await bridge.channel.browserPublishSend(run.account.id);
      if (r.ok) {
        await onScriptSendSuccess(run);
        setFill({ state: 'sent', msg: '已保存到平台草稿箱，请到「投放中心」审批发布' });
      } else {
        setFill({ state: 'ready', msg: r.message || '发送未完成，请在浏览器窗口内人工完成' });
      }
    } catch (e) {
      setFill({ state: 'ready', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  /** 手动兜底：脚本异常/未训练渠道，直接打开发布页人工发布 */
  const openPublishPageManual = async () => {
    try {
      await bridge.browser.open(meta?.manualEntry.url ?? '', labelOf(channelPlatform ?? ''));
    } catch (e) {
      toast.error(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /* ---------- 进入执行：登记记录 + 按模式分流执行 ---------- */
  const startExecute = async (planList: PickerPlan[] = plans) => {
    if (planList.length === 0) return;
    setBusy(true);
    setFill({ state: 'idle', msg: '' });
    try {
      const next: ChannelRun[] = planList.map((p) => {
        const account = accounts.find((a) => a.id === p.accountId) ?? null;
        const isDirect =
          !!account &&
          account.mode === 'api' &&
          selectDescriptor(descriptors, p.platform)?.capabilities.apiPublish === true;
        return {
          platform: p.platform,
          account,
          recordId: uid('pub'),
          status: isDirect ? 'running' : 'semi-auto',
        };
      });
      // OP-11：逐条登记，单条失败只标记该渠道，不中断整批——
      // 避免「部分已入库 + UI 停在规划步」再次点击时对同批渠道重复登记
      let regFailed = 0;
      for (const run of next) {
        try {
          await bridge.channel.publishRecordStart({
            id: run.recordId,
            scheduleItemId: item.id,
            platform: run.platform,
            channelAccountId: run.account?.id ?? null,
            mode: run.account?.mode ?? 'semi-auto',
          });
        } catch (e) {
          run.status = 'failed';
          run.message = `登记失败：${e instanceof Error ? e.message : String(e)}`;
          regFailed++;
        }
      }
      setRuns(next);
      setStep('execute');
      if (regFailed > 0) {
        toast.error(`${regFailed} 个渠道登记失败，可重试或改用半自动发布包`);
      }
      // 直投串行队列：登记成功的才执行，失败不中断后续渠道
      const directRuns = next.filter((r) => r.status !== 'failed' && isDirectRun(r));
      for (const run of directRuns) {
        await runDirect(run);
      }
      // 半自动脚本：登记成功即直接打开浏览器自动填充（账号闸门已保证登录态有效）
      const autoRun = next.find((r) => r.status !== 'failed' && r.account && !isDirectRun(r));
      if (autoRun) void runScriptFill(autoRun);
    } finally {
      setBusy(false);
    }
  };

  /**
   * OP-25：脚本发送（存草稿箱）成功 → 记录推进为 DraftSaved。
   * 后续「审批 → 群发 → 回填链接」在投放中心由人工完成。
   */
  const onScriptSendSuccess = async (run: ChannelRun) => {
    try {
      await advanceRecord(run.recordId, { status: 'DraftSaved' });
      patchRun(run.platform, {
        status: 'draft-saved',
        message: '已保存到平台草稿箱，待投放中心审批发布',
      });
    } catch (e) {
      toast.error(`草稿状态推进失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /* ---------- 完成投放 ---------- */
  /**
   * OP-24：半自动流程下允许「带待确认渠道」完成投放——
   * 有已发布渠道直接完成；全部待确认时弹窗告知（渠道保持待确认，可在投放中心补确认），
   * 不再死卡在「本次投放未完成」。
   * （confirmFinish / lastRecordsRef 的 hooks 声明在组件顶部，位于提前 return 之前）
   */

  const finish = async () => {
    let records: PublishRecord[] = [];
    try {
      records = await bridge.channel.publishRecordList(item.id);
    } catch {
      records = [];
    }
    lastRecordsRef.current = records;
    const publishedCount = records.filter((r) => r.status === 'Published').length;
    const draftCount = records.filter((r) => r.status === 'DraftSaved').length;
    const pendingCount = records.filter((r) => r.status === 'Pending').length;
    // 只有「纯未执行」才需要确认放行；已入草稿箱视为投放有实际进展，可直接完成
    if (publishedCount === 0 && draftCount === 0 && pendingCount > 0) {
      setConfirmFinish(pendingCount);
      return;
    }
    onComplete({ records });
  };

  const anyRunning =
    runs.some((r) => r.status === 'running') || busy || fill.state === 'running';
  const run = runs[0] ?? null;

  return (
    <>
      <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={() => { if (!anyRunning) onClose(); }}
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
                {step === 'plan' ? '选择投放渠道（异常兜底）' : '投放'}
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
            <button
              onClick={() => { if (!anyRunning) onClose(); }}
              disabled={anyRunning}
              className={cn('p-2 hover:bg-white rounded-xl text-slate-400', anyRunning && 'opacity-40 pointer-events-none')}
              title={anyRunning ? '投放执行中，暂不能关闭' : '关闭'}
            >
              <X size={18} />
            </button>
          </div>

          {/* 内容区 */}
          <div className="p-5 overflow-y-auto">
            {gate === 'checking' ? (
              /* OP-28：账号有效性校验中 */
              <div className="py-12 text-center">
                <Loader2 size={24} className="mx-auto animate-spin text-slate-300" />
                <p className="mt-3 text-xs text-slate-400">正在校验渠道账号登录态…</p>
              </div>
            ) : gate === 'blocked' ? (
              /* OP-28：渠道无有效登录态账号，拦截投放并引导先完成验证 */
              <div className="py-6 text-center space-y-3">
                <ShieldAlert size={26} className="mx-auto text-rose-500" />
                <p className="text-sm font-bold text-slate-800">该渠道暂无有效账号，已停止投放</p>
                <p className="text-xs text-slate-400 leading-5">
                  「{labelOf(channelPlatform)}」下没有已验证的账号（未验证 / 凭证失效 / 尚未配置）。
                  <br />
                  {meta?.defaultMode === 'api'
                    ? '请先到「渠道配置 → 账号管理」配置 AppID / AppSecret 并完成连接测试。'
                    : '请先到「渠道配置 → 账号管理」完成扫码登录，再回来重新检测。'}
                </p>
                {/* 账号状态详情，帮助定位问题 */}
                {selectAccountsByPlatform(accounts, channelPlatform).length > 0 && (
                  <div className="mt-4 mx-auto max-w-xs text-left bg-slate-50 rounded-xl p-3 space-y-2">
                    <p className="text-xs font-bold text-slate-500">当前账号状态：</p>
                    {selectAccountsByPlatform(accounts, channelPlatform).map((a) => (
                      <div key={a.id} className="flex items-center justify-between text-xs">
                        <span className="text-slate-700 truncate flex-1">{a.name}</span>
                        <span className="ml-2 shrink-0">
                          {a.status === 'connected' ? (
                            <span className="text-emerald-600">已验证</span>
                          ) : a.status === 'expired' ? (
                            <span className="text-rose-500">凭证失效</span>
                          ) : (
                            <span className="text-slate-400">未验证</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => void beginAutoExecute()}
                  className="inline-flex items-center gap-2 px-5 h-10 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 shadow-lg shadow-blue-500/20"
                >
                  重新检测
                </button>
              </div>
            ) : step === 'plan' ? (
              busy && runs.length === 0 ? (
                /* OP-27：自动登记进行中，避免规划面板闪现 */
                <div className="py-12 text-center text-xs text-slate-400">
                  正在按既定渠道准备投放…
                </div>
              ) : (
                /* 兜底：仅既定渠道校验失败时展示，允许改选合规渠道 */
                <MultiChannelPicker
                  item={item}
                  descriptors={descriptors}
                  accounts={accounts}
                  plans={plans}
                  onChange={setPlans}
                  onNext={() => void startExecute()}
                />
              )
            ) : (
              /* 执行面板：按渠道模式分流 —— 直投显示进度/结果，半自动显示脚本填充界面 */
              <div className="space-y-4">
                {/* 直投渠道：显示投放状态 */}
                {run && isDirectRun(run) && (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                    {run.status === 'running' && (
                      <>
                        <p className="flex items-center gap-2 text-sm font-bold text-slate-700">
                          <Loader2 size={16} className="animate-spin text-blue-600" />
                          正在通过官方 API 发布…
                        </p>
                        <p className="text-xs text-slate-500 leading-5">
                          正在创建草稿并提交平台审核，通常需要 10-30 秒，请稍候。
                        </p>
                      </>
                    )}
                    {run.status === 'published' && (
                      <>
                        <p className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                          <CheckCircle2 size={16} />
                          {isDirectRun(run) && run.platform === 'OfficialAccount'
                            ? '已发送到草稿箱'
                            : '发布成功'}
                        </p>
                        {run.url ? (
                          <div className="space-y-1">
                            <p className="text-xs text-slate-500">文章链接：</p>
                            <a
                              href={run.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs text-blue-600 hover:underline break-all block"
                            >
                              {run.url}
                            </a>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500 leading-5">
                            {run.message || '已提交平台审核，稍后可在公众号后台查看'}
                          </p>
                        )}
                      </>
                    )}
                    {run.status === 'failed' && (
                      <>
                        <p className="text-sm font-bold text-rose-600">发布失败</p>
                        <p className="text-xs text-slate-500 break-all leading-5">
                          {run.message}
                        </p>
                        <div className="flex gap-2">
                          <button
                            onClick={() => void runDirect(run)}
                            disabled={anyRunning}
                            className="flex-1 inline-flex items-center justify-center gap-2 h-10 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50"
                          >
                            <RefreshCw size={14} />
                            重试发布
                          </button>
                          {onEditContent && (
                            <button
                              onClick={onEditContent}
                              className="flex-1 inline-flex items-center justify-center gap-2 h-10 rounded-xl border border-slate-200 bg-white text-slate-600 text-sm font-bold hover:bg-slate-50"
                            >
                              <Edit3 size={14} />
                              返回编辑内容
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* 半自动渠道：浏览器脚本填充界面 */}
                {run && !isDirectRun(run) && (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                    {fill.state === 'running' && (
                      <p className="flex items-center gap-2 text-sm font-bold text-slate-700">
                        <Loader2 size={16} className="animate-spin text-blue-600" />
                        正在打开浏览器并自动填充内容…
                      </p>
                    )}
                    {fill.state === 'ready' && (
                      <>
                        <p className="flex items-center gap-2 text-sm font-bold text-slate-800">
                          <Bot size={16} className="text-violet-600" />
                          浏览器已打开，内容已自动填充
                        </p>
                        <p className="text-xs text-slate-500 leading-5">
                          请在浏览器窗口内核对内容，点下方「发送」；平台的最后安全确认（扫码 /
                          验证）请在窗口内人工完成。
                        </p>
                        <button
                          onClick={() => run && void runScriptSend(run)}
                          disabled={anyRunning}
                          className="w-full inline-flex items-center justify-center gap-2 h-11 bg-violet-600 text-white rounded-xl text-sm font-bold hover:bg-violet-700 transition-all disabled:opacity-50"
                        >
                          <Bot size={14} />
                          发送（存入草稿箱）
                        </button>
                      </>
                    )}
                    {fill.state === 'sent' && (
                      <>
                        <p className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                          <CheckCircle2 size={16} />
                          已保存到平台草稿箱
                        </p>
                        <p className="text-xs text-slate-500 leading-5">
                          请到「投放中心」审批发布（群发 / 回填链接）完成闭环。
                        </p>
                      </>
                    )}
                    {fill.state === 'failed' && (
                      <>
                        <p className="text-sm font-bold text-rose-600">自动投放未完成</p>
                        <p className="text-xs text-slate-500 break-all leading-5">{fill.msg}</p>
                        <div className="flex gap-2">
                          {run?.account && (
                            <button
                              onClick={() => void runScriptFill(run)}
                              disabled={anyRunning}
                              className="flex-1 h-10 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50"
                            >
                              重试自动填充
                            </button>
                          )}
                          <button
                            onClick={() => void openPublishPageManual()}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-600 hover:bg-slate-50"
                          >
                            <ExternalLink size={14} />
                            打开发布页手动发布
                          </button>
                        </div>
                      </>
                    )}
                    {fill.state === 'idle' && (
                      <>
                        <p className="text-sm font-bold text-slate-700">等待执行</p>
                        <p className="text-xs text-slate-500 leading-5">
                          {run?.account
                            ? '点击下方按钮打开浏览器并自动填充内容。'
                            : '未指定执行账号，可打开发布页手动发布。'}
                        </p>
                        {run?.account && (
                          <button
                            onClick={() => void runScriptFill(run)}
                            disabled={anyRunning}
                            className="w-full inline-flex items-center justify-center gap-2 h-11 bg-violet-600 text-white rounded-xl text-sm font-bold hover:bg-violet-700 disabled:opacity-50"
                          >
                            <Bot size={14} />
                            打开浏览器自动填充
                          </button>
                        )}
                        {!run?.account && (
                          <button
                            onClick={() => void openPublishPageManual()}
                            className="w-full inline-flex items-center justify-center gap-2 h-11 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700"
                          >
                            <ExternalLink size={14} />
                            打开发布页
                          </button>
                        )}
                      </>
                    )}
                    {fill.msg && fill.state !== 'failed' && fill.state !== 'running' && (
                      <p className="text-[10px] text-slate-400 bg-white/70 rounded-lg px-2.5 py-1.5 leading-4 break-all">
                        {fill.msg}
                      </p>
                    )}
                  </div>
                )}

                <button
                  onClick={() => void finish()}
                  disabled={anyRunning}
                  className="w-full inline-flex items-center justify-center gap-2 h-11 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800 disabled:opacity-60"
                >
                  完成投放
                </button>
                <p className="text-[11px] text-slate-400 text-center">
                  发布记录已登记，可稍后在投放中心查看与补确认
                </p>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>

    {/* OP-24：全部渠道待确认时允许带「待确认」结束投放（记录保留，可投放中心补确认） */}
    <ConfirmDialog
      open={confirmFinish !== null}
      title="仍有渠道未确认发布"
      message={`有 ${confirmFinish ?? 0} 个渠道尚未点「确认已投放」。结束后这些渠道保持「待确认」，发布记录已登记，可稍后在投放中心补确认。确定结束本次投放？`}
      confirmText="结束投放"
      tone="danger"
      onConfirm={() => {
        setConfirmFinish(null);
        onComplete({ records: lastRecordsRef.current });
      }}
      onCancel={() => setConfirmFinish(null)}
    />
    </>
  );
}
