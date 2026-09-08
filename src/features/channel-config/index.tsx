/**
 * 渠道配置 —— 投放渠道与账号配置的独立模块
 *
 * 职责：
 * - 渠道能力总览：L1 直投 / L2 受限 / L3 半自动，一目了然
 * - 渠道账号配置：凭证按主进程 descriptor schema 渲染，safeStorage 加密存储
 * - 连接测试：配置完成后可一键测试渠道连通性
 *
 * 投放执行入口在「线上运营」排期（PublishModal），投放结果见「投放中心」。
 */
import { useEffect } from 'react';
import { Plug, ShieldCheck, Sparkles } from 'lucide-react';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import ChannelOverview from './ChannelOverview';
import AccountManager from './AccountManager';

export default function ChannelConfig() {
  const loaded = useChannelAccountsStore((s) => s.loaded);
  const load = useChannelAccountsStore((s) => s.load);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* 页头 */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-5 text-white shadow-xl">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Plug size={20} className="text-blue-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                渠道配置
                <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-[10px] font-bold rounded border border-blue-400/30 uppercase tracking-wider">
                  渠道即插件
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                集中配置各投放渠道的账号凭证并测试连通，配置一次、排期直投
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={12} className="text-emerald-400" />
              凭证系统级加密存储
            </span>
            <span className="flex items-center gap-1.5">
              <Sparkles size={12} className="text-blue-400" />
              公众号 API 直投 · 其余渠道半自动发布包
            </span>
          </div>
        </div>
      </div>

      {/* 渠道能力总览（descriptor 驱动） */}
      <ChannelOverview />

      {/* 渠道账号管理 */}
      <AccountManager />
    </div>
  );
}
