/**
 * 多渠道规划面板（P03 第一步）—— 一个问题勾选目标渠道 + 逐渠道选账号
 *
 * 渠道列表由主进程 descriptor 驱动（注册表镜像），不硬编码平台名；
 * 前置校验失败的渠道标红禁用（validatePublish 拦截），其余渠道可继续。
 */
import { Check, ShieldAlert, Zap } from 'lucide-react';
import type { ScheduleItem } from '@/types';
import { cn } from '@/lib/utils';
import type {
  ChannelAccount,
  ChannelDescriptor,
  ChannelPlatform,
} from '../../../../../electron/shared/contract';
import { MODE_LABEL } from '@/services/publish/registry';
import { validatePublish } from '../publish-flow';
import { getContentKind } from '../../content/types';
import { PlatformIcon } from '../../Common';

/** 单渠道投放规划：勾选状态 + 账号选择（'' = 未指定账号，走半自动发布包） */
export interface PickerPlan {
  platform: ChannelPlatform;
  accountId: string;
}

interface MultiChannelPickerProps {
  item: ScheduleItem;
  descriptors: ChannelDescriptor[];
  accounts: ChannelAccount[];
  plans: PickerPlan[];
  onChange: (plans: PickerPlan[]) => void;
  onNext: () => void;
}

export default function MultiChannelPicker({
  item,
  descriptors,
  accounts,
  plans,
  onChange,
  onNext,
}: MultiChannelPickerProps) {
  // OP-23：内容形态决定可投渠道——只展示声明支持当前内容形态的渠道
  //（文章 → 公众号 / 小红书；视频 → 抖音 / 视频号 / 快手 / 小红书）
  const kind = getContentKind(item);
  const eligible = descriptors.filter((d) =>
    d.capabilities.contentKinds.includes(kind)
  );

  const toggle = (d: ChannelDescriptor) => {
    if (!validatePublish(item, d.platform).ok) return; // 校验失败禁选
    const has = plans.some((p) => p.platform === d.platform);
    onChange(
      has
        ? plans.filter((p) => p.platform !== d.platform)
        : [...plans, { platform: d.platform, accountId: '' }]
    );
  };

  const setAccount = (platform: PickerPlan['platform'], accountId: string) => {
    onChange(plans.map((p) => (p.platform === platform ? { ...p, accountId } : p)));
  };

  const ready = plans.length > 0;

  return (
    <div className="space-y-3">
      <div>
        <p className="text-[11px] font-bold text-slate-400 mb-2">
          选择投放渠道（可多选）· 当前内容：{kind === 'article' ? '文章 / 图文' : '视频'}
          ，仅展示支持的渠道
        </p>
        {kind === 'video' && (
          <p className="text-[11px] text-amber-600 mb-2">
            视频自动投放开发中（暂无对应模型），当前请通过半自动发布包完成投放；文章 / 图文已支持公众号 API 直投
          </p>
        )}
        {eligible.length === 0 ? (
          <p className="text-[11px] text-slate-400 p-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
            当前内容形态暂无可用投放渠道
          </p>
        ) : (
          <div className="grid gap-2">
            {eligible.map((d) => {
            const v = validatePublish(item, d.platform);
            const checked = plans.some((p) => p.platform === d.platform);
            const blocked = !v.ok;
            return (
              <div
                key={d.platform}
                className={cn(
                  'rounded-xl border transition-all',
                  blocked
                    ? 'border-rose-200 bg-rose-50/40 opacity-80'
                    : checked
                      ? 'border-blue-300 bg-blue-50/50 ring-1 ring-blue-200'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                )}
              >
                <button
                  onClick={() => toggle(d)}
                  disabled={blocked}
                  className="w-full flex items-center gap-3 p-3 text-left"
                >
                  <span
                    className={cn(
                      'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                      checked ? 'bg-blue-600 border-blue-600' : 'border-slate-300 bg-white'
                    )}
                  >
                    {checked && <Check size={11} className="text-white" />}
                  </span>
                  <PlatformIcon platform={d.platform} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      {d.label}
                      <span
                        className={cn(
                          'px-1.5 py-0.5 text-[10px] font-bold rounded border',
                          d.tier === 'L1'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : d.tier === 'L2'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                        )}
                      >
                        {d.tier}
                      </span>
                      {d.capabilities.apiPublish && (
                        <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold rounded">
                          可直投
                        </span>
                      )}
                    </p>
                    {blocked ? (
                      <p className="text-[10px] text-rose-500 mt-0.5 flex items-center gap-1">
                        <ShieldAlert size={10} />
                        {v.message}
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-400 mt-0.5">{d.tierDesc}</p>
                    )}
                  </div>
                </button>

                {/* 账号选择（勾选后展开） */}
                {checked && (
                  <div className="px-3 pb-3 pl-10 space-y-1.5">
                    {accounts.filter((a) => a.platform === d.platform && a.status !== 'disabled')
                      .length === 0 ? (
                      <p className="text-[11px] text-slate-400 p-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/50">
                        尚未配置该渠道账号，将使用半自动发布包投放
                      </p>
                    ) : (
                      accounts
                        .filter((a) => a.platform === d.platform && a.status !== 'disabled')
                        .map((a) => {
                          // OP-10：凭证失效账号弱化展示并标红提示，可选中但需自担直投失败风险
                          const expired = a.status === 'expired';
                          const selected =
                            plans.find((p) => p.platform === d.platform)?.accountId === a.id;
                          return (
                            <button
                              key={a.id}
                              onClick={() => setAccount(d.platform, a.id)}
                              className={cn(
                                'w-full flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-all',
                                selected
                                  ? expired
                                    ? 'bg-rose-50/60 border-rose-300'
                                    : 'bg-blue-50/60 border-blue-300'
                                  : expired
                                    ? 'bg-rose-50/30 border-rose-200 opacity-70 hover:opacity-100'
                                    : 'bg-white border-slate-200 hover:border-slate-300'
                              )}
                            >
                              <Zap
                                size={12}
                                className={cn('shrink-0', expired ? 'text-rose-400' : 'text-slate-400')}
                              />
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-bold text-slate-700 truncate flex items-center gap-1.5">
                                  {a.name}
                                  {expired && (
                                    <span className="shrink-0 px-1 py-0.5 text-[9px] font-bold rounded bg-rose-100 text-rose-600 border border-rose-200">
                                      凭证失效 · 直投可能失败
                                    </span>
                                  )}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {MODE_LABEL[a.mode]} ·{' '}
                                  {a.status === 'connected'
                                    ? '已连接'
                                    : a.status === 'expired'
                                      ? '凭证失效，建议先到渠道配置重新登录'
                                      : '未验证'}
                                </p>
                              </div>
                            </button>
                          );
                        })
                    )}
                    {accounts.some((a) => a.platform === d.platform && a.status !== 'disabled') && (
                      <button
                        onClick={() => setAccount(d.platform, '')}
                        className={cn(
                          'w-full p-2 rounded-lg border text-[11px] transition-all',
                          plans.find((p) => p.platform === d.platform)?.accountId === ''
                            ? 'bg-amber-50/60 border-amber-200 text-amber-700'
                            : 'border-slate-200 text-slate-400 hover:text-slate-600'
                        )}
                      >
                        不指定账号（半自动发布包）
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        )}
      </div>

      <button
        onClick={onNext}
        disabled={!ready}
        className="w-full inline-flex items-center justify-center gap-2 h-11 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 shadow-lg shadow-blue-500/20 disabled:opacity-60"
      >
        开始投放（{plans.length} 个渠道）
      </button>
    </div>
  );
}
