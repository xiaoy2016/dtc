import { useEffect, useMemo, useState } from 'react';
import { useContractsStore } from '@/store/contracts';
import type { ContractRecord } from '../../electron/shared/contract';
import { FileText, CheckCircle, Clock, PenTool, Search, Filter, Plus, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { formatCurrency } from '@/lib/utils';
import { StatusBadge as BaseStatusBadge } from '@/components/ui/StatusBadge';
import { CONTRACT_STATUS_META, CONTRACT_STATUS_LABELS as STATUS_LABELS } from '@/lib/labels';

/** 合同状态 → 徽标映射；样式来自 labels 唯一来源，渲染实现复用 ui/StatusBadge */
const STATUS_ORDER: ContractRecord['status'][] = ['Quoted', 'Signed', 'Paid', 'Completed'];

const StatusBadge = ({ status }: { status: ContractRecord['status'] }) => (
  <BaseStatusBadge
    status={status}
    meta={CONTRACT_STATUS_META}
    className="px-2.5 py-1 rounded-full"
  />
);

const fmtAmount = (n: number) => formatCurrency(n);
const fmtDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString('zh-CN');
  } catch {
    return iso;
  }
};

export default function LTCManagement() {
  const { items, loaded, loading, load, update } = useContractsStore();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ContractRecord['status'] | 'all'>('all');

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return items.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (kw && !c.id.toLowerCase().includes(kw) && !c.customerName.toLowerCase().includes(kw))
        return false;
      return true;
    });
  }, [items, search, statusFilter]);

  const stats = useMemo(() => {
    const pendingSign = items.filter((c) => c.status === 'Quoted' || c.status === 'Signed').length;
    const pendingPaid = items
      .filter((c) => c.status === 'Signed')
      .reduce((sum, c) => sum + c.amount, 0);
    const completed = items.filter((c) => c.status === 'Completed').length;
    return { pendingSign, pendingPaid, completed };
  }, [items]);

  const advanceStatus = (contract: ContractRecord) => {
    const idx = STATUS_ORDER.indexOf(contract.status);
    if (idx < 0 || idx >= STATUS_ORDER.length - 1) return;
    const next = STATUS_ORDER[idx + 1];
    update(contract.id, { status: next });
  };

  return (
    <div className="space-y-6">
      {/* LTC Summary Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
            <PenTool size={20} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">待签署合同</p>
            <p className="text-lg font-bold text-slate-900">{stats.pendingSign} 份</p>
          </div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
            <Clock size={20} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">待确认回款</p>
            <p className="text-lg font-bold text-slate-900">{fmtAmount(stats.pendingPaid)}</p>
          </div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
            <CheckCircle size={20} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">已完成合同</p>
            <p className="text-lg font-bold text-slate-900">{stats.completed} 笔</p>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="relative w-full sm:w-96">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索合同编号、客户姓名..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-sm"
          />
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ContractRecord['status'] | 'all')}
            className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 transition-all text-sm font-medium cursor-pointer outline-none"
          >
            <option value="all">全部状态</option>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <button className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all text-sm font-medium">
            <Plus size={18} />
            <span>新建合同</span>
          </button>
        </div>
      </div>

      {/* Contracts Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {loading && !loaded ? (
          <div className="flex items-center justify-center py-20 text-slate-400">
            <Loader2 className="animate-spin" size={24} />
            <span className="ml-2 text-sm">加载合同数据...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-slate-400">
            <FileText size={32} className="mb-2 opacity-50" />
            <p className="text-sm">
              {items.length === 0 ? '暂无合同记录，从线索成交后自动生成' : '无匹配的合同'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100">
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">合同编号</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">客户姓名</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">合同金额</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">状态</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">CDS 编号</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">创建日期</th>
                  <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filtered.map((contract) => (
                  <motion.tr
                    key={contract.id}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="hover:bg-slate-50/50 transition-colors group"
                  >
                    <td className="px-6 py-4">
                      <p className="text-xs font-bold text-slate-900 font-mono">{contract.id}</p>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm font-bold text-slate-900">{contract.customerName}</p>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-xs font-bold text-slate-900">{fmtAmount(contract.amount)}</p>
                    </td>
                    <td className="px-6 py-4">
                      <StatusBadge status={contract.status} />
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-xs text-slate-500 font-mono">{contract.cdsDeliveryId || '-'}</p>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-xs text-slate-500">{fmtDate(contract.createdAt)}</p>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                          title="查看详情"
                        >
                          <FileText size={16} />
                        </button>
                        {contract.status !== 'Completed' && (
                          <button
                            onClick={() => advanceStatus(contract)}
                            className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                            title={`推进到「${STATUS_LABELS[STATUS_ORDER[STATUS_ORDER.indexOf(contract.status) + 1]]}」`}
                          >
                            <CheckCircle size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
