import { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';
import type { ContractRecord } from '@/store/contracts';
import { useLeadsStore } from '@/store/leads';
import { StatusBadge as BaseStatusBadge } from '@/components/ui/StatusBadge';
import {
  CONTRACT_STATUS_FLOW,
  CONTRACT_STATUS_META,
  CONTRACT_STATUS_LABELS,
} from '@/lib/labels';
import { formatCurrency } from '@/lib/utils';

interface Props {
  contract: ContractRecord;
  onClose: () => void;
  /** 推进到下一状态（主进程 contract:advance 守卫） */
  onAdvance: (contract: ContractRecord) => void;
  /** 终止合同（进入 Terminated 终态） */
  onTerminate: (contract: ContractRecord) => void;
  /** 打开编辑弹窗 */
  onEdit: (contract: ContractRecord) => void;
}

/** 合同状态 → 徽标映射；样式来自 labels 唯一来源，渲染实现复用 ui/StatusBadge */
const ContractStatusBadge = ({ status }: { status: ContractRecord['status'] }) => (
  <BaseStatusBadge
    status={status}
    meta={CONTRACT_STATUS_META}
    className="px-2.5 py-1 rounded-full"
  />
);

/** 线性流转路径（不含终态 Terminated），用于「推进到下一状态」按钮的目标状态文案 */
const LINEAR_FLOW: ContractRecord['status'][] = CONTRACT_STATUS_FLOW.filter(
  (s) => s !== 'Terminated'
);

const fmtDateTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('zh-CN');
  } catch {
    return iso;
  }
};

/**
 * 合同详情抽屉（LTC 转化）。
 * 全字段展示 + 状态操作区；状态推进 / 终止都经父组件注入回调走主进程状态机。
 */
export default function ContractDetailDrawer({ contract, onClose, onAdvance, onTerminate, onEdit }: Props) {
  const leadItems = useLeadsStore((s) => s.items);
  const leadsLoaded = useLeadsStore((s) => s.loaded);
  const loadLeads = useLeadsStore((s) => s.load);

  // 关联线索名称展示用
  useEffect(() => {
    if (!leadsLoaded) void loadLeads();
  }, [leadsLoaded, loadLeads]);

  const lead = leadItems.find((l) => l.id === contract.leadId);
  const isTerminal = contract.status === 'Completed' || contract.status === 'Terminated';
  const nextStatus = LINEAR_FLOW[LINEAR_FLOW.indexOf(contract.status) + 1];

  const handleTerminate = () => {
    if (window.confirm(`确定终止与「${contract.customerName}」的合同 ${contract.id} 吗？终止后不可再推进。`)) {
      onTerminate(contract);
    }
  };

  return (
    <AnimatePresence mode="wait">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40"
      />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed right-0 top-0 h-full w-[500px] bg-white shadow-2xl z-50 overflow-y-auto"
      >
        <div className="p-8">
          <div className="flex justify-between items-start mb-8">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-mono text-slate-400">{contract.id}</span>
                <ContractStatusBadge status={contract.status} />
              </div>
              <h3 className="text-2xl font-bold text-slate-900">{contract.customerName}</h3>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-100 rounded-full transition-colors"
            >
              <X size={18} />
            </button>
          </div>

          <div className="space-y-8">
            {/* 基本信息 */}
            <div className="grid grid-cols-2 gap-6">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">合同金额</label>
                <p className="text-sm font-bold text-slate-900">{formatCurrency(contract.amount)}</p>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">关联线索</label>
                <p className="text-sm font-bold text-slate-900">
                  {lead ? lead.name : contract.leadId || '-'}
                </p>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">CDS 交付编号</label>
                <p className="text-sm font-bold text-slate-900 font-mono">{contract.cdsDeliveryId || '-'}</p>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">创建时间</label>
                <p className="text-sm font-bold text-slate-900">{fmtDateTime(contract.createdAt)}</p>
              </div>
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">最近更新</label>
                <p className="text-sm font-bold text-slate-900">{fmtDateTime(contract.updatedAt)}</p>
              </div>
            </div>

            {/* 服务项目 */}
            <div className="bg-slate-50 rounded-2xl p-6">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">服务项目</h4>
              {contract.items.length === 0 ? (
                <p className="text-sm text-slate-400">暂无服务项目</p>
              ) : (
                <ul className="space-y-2.5">
                  {contract.items.map((item, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm text-slate-700">
                      <span className="mt-0.5 w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-500 shrink-0">
                        {i + 1}
                      </span>
                      <span className="font-medium">{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 状态操作区 */}
            <div className="border-t border-slate-100 pt-6">
              <div className="flex gap-3">
                {!isTerminal && nextStatus && (
                  <button
                    onClick={() => onAdvance(contract)}
                    className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 shadow-lg shadow-blue-500/20 transition-all"
                  >
                    推进到「{CONTRACT_STATUS_LABELS[nextStatus]}」
                  </button>
                )}
                {!isTerminal && (
                  <button
                    onClick={handleTerminate}
                    className="flex-1 py-3 border border-red-200 text-red-600 rounded-xl text-sm font-bold hover:bg-red-50 transition-all"
                  >
                    终止合同
                  </button>
                )}
                <button
                  onClick={() => onEdit(contract)}
                  className="flex-1 py-3 border border-slate-200 text-slate-600 rounded-xl text-sm font-bold hover:bg-slate-50 transition-all"
                >
                  编辑
                </button>
              </div>
              {isTerminal && (
                <p className="text-xs text-slate-400 mt-3 text-center">
                  {contract.status === 'Completed' ? '该合同已完成（终态）' : '该合同已终止（终态）'}
                </p>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
