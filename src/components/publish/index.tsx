/**
 * 投放中心 —— 投放记录模块
 *
 * 职责：
 * - 投放记录：已投放任务与作品链接
 *
 * 渠道账号与投放渠道的配置测试已独立到「渠道配置」模块；
 * 投放执行入口仍在「线上运营」排期（PublishModal）。
 */
import { Rocket, ShieldCheck } from 'lucide-react';
import PublishRecords from './PublishRecords';

export default function PublishCenter() {
  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* 页头 */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-5 text-white shadow-xl">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Rocket size={20} className="text-blue-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                投放中心
                <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-[10px] font-bold rounded border border-blue-400/30 uppercase tracking-wider">
                  投放记录
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                已投放任务与作品链接，投放渠道在「渠道配置」模块管理
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={12} className="text-emerald-400" />
              投放结果持久化存储
            </span>
          </div>
        </div>
      </div>

      {/* 投放记录 */}
      <PublishRecords />
    </div>
  );
}
