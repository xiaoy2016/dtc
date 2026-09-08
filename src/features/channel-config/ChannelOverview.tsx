/**
 * 渠道总览 —— 注册表镜像驱动的渠道能力卡片行
 * 展示各渠道的投放分级、直投能力与账号配置数（点卡片新增该渠道账号由上层处理）。
 */
import { Rocket, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import { TIER_LABEL } from '@/services/publish/registry';
import { PlatformIcon } from '@/components/online-ops/Common';

const TIER_STYLE: Record<string, { badge: string; ring: string }> = {
  L1: { badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', ring: 'hover:border-emerald-200' },
  L2: { badge: 'bg-amber-50 text-amber-700 border-amber-200', ring: 'hover:border-amber-200' },
  L3: { badge: 'bg-slate-100 text-slate-500 border-slate-200', ring: 'hover:border-slate-300' },
};

export default function ChannelOverview() {
  const descriptors = useChannelAccountsStore((s) => s.descriptors);
  const accounts = useChannelAccountsStore((s) => s.accounts);

  if (descriptors.length === 0) return null;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
      {descriptors.map((d) => {
        const style = TIER_STYLE[d.tier];
        const count = accounts.filter((a) => a.platform === d.platform).length;
        return (
          <div
            key={d.platform}
            className={cn(
              'p-4 rounded-2xl border border-slate-200 bg-white shadow-sm transition-all',
              style.ring
            )}
          >
            <div className="flex items-center justify-between mb-3">
              <PlatformIcon platform={d.platform} />
              <span
                className={cn(
                  'px-1.5 py-0.5 text-[10px] font-bold rounded border',
                  style.badge
                )}
              >
                {d.tier} {TIER_LABEL[d.tier]}
              </span>
            </div>
            <p className="text-sm font-bold text-slate-900">{d.label}</p>
            <p className="mt-1 text-[10px] text-slate-400 leading-4 line-clamp-2">
              {d.tierDesc}
            </p>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[10px] text-slate-400 flex items-center gap-1">
                <Rocket size={10} />
                {count > 0 ? `已配置 ${count} 个账号` : '未配置账号'}
              </span>
              {d.capabilities.apiPublish && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-emerald-50 text-emerald-600 text-[9px] font-bold rounded">
                  <Zap size={9} />
                  API 直投
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
