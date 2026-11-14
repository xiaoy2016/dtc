import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useContractsStore, type ContractRecord } from '@/store/contracts';
import { useLeadsStore } from '@/store/leads';
import { toast } from '@/components/ui/Toast';

interface Props {
  open: boolean;
  /** 编辑模式传入既有合同；null = 新建 */
  editing: ContractRecord | null;
  onClose: () => void;
  /** 保存成功后的回调（父组件负责关闭弹窗） */
  onSaved: () => void;
}

/**
 * 合同新建 / 编辑弹窗（LTC 转化）。
 * 状态字段不在表单内 —— 状态只能经主进程 contract:advance 状态机推进。
 * 新建成功后 reload 保持列表与 DB 排序一致；编辑只改业务字段，不动 status。
 */
export default function ContractFormModal({ open, editing, onClose, onSaved }: Props) {
  const insert = useContractsStore((s) => s.insert);
  const update = useContractsStore((s) => s.update);
  const reload = useContractsStore((s) => s.reload);

  const leadItems = useLeadsStore((s) => s.items);
  const leadsLoaded = useLeadsStore((s) => s.loaded);
  const loadLeads = useLeadsStore((s) => s.load);

  const [customerName, setCustomerName] = useState('');
  const [leadId, setLeadId] = useState('');
  const [amount, setAmount] = useState('');
  const [itemsText, setItemsText] = useState('');
  const [cdsDeliveryId, setCdsDeliveryId] = useState('');
  const [saving, setSaving] = useState(false);

  // 每次打开时按编辑目标重置表单
  useEffect(() => {
    if (!open) return;
    setCustomerName(editing?.customerName ?? '');
    setLeadId('');
    setAmount(editing?.amount ? String(editing.amount) : '');
    setItemsText((editing?.items ?? []).join('\n'));
    setCdsDeliveryId(editing?.cdsDeliveryId ?? '');
    setSaving(false);
  }, [open, editing]);

  // 关联线索下拉数据源（仅新建模式使用）
  useEffect(() => {
    if (open && !leadsLoaded) void loadLeads();
  }, [open, leadsLoaded, loadLeads]);

  const handleSubmit = async () => {
    if (!customerName.trim()) {
      toast.error('请填写客户姓名');
      return;
    }
    const payload = {
      customerName: customerName.trim(),
      amount: Number(amount) || 0,
      items: itemsText.split('\n').map((s) => s.trim()).filter(Boolean),
      cdsDeliveryId: cdsDeliveryId.trim() || null,
    };
    try {
      setSaving(true);
      if (editing) {
        // 编辑模式：只更新业务字段，不动 status（状态走 contract:advance）
        await update(editing.id, payload);
        toast.success('合同已保存');
      } else {
        await insert({ ...payload, leadId });
        await reload();
        toast.success('合同已创建');
      }
      onSaved();
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 flex items-center justify-center z-[60] p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
          />
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden relative z-10"
          >
            <div className="p-8 border-b border-slate-100">
              <h3 className="text-xl font-bold text-slate-900">
                {editing ? '编辑合同' : '新建合同'}
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                {editing ? `合同编号 ${editing.id}，状态变更请使用详情页的状态推进` : '登记一份新的合同（默认报价状态）'}
              </p>
            </div>
            <div className="p-8 space-y-6 max-h-[60vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">客户姓名 *</label>
                  <input
                    type="text"
                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                    placeholder="请输入客户姓名"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">合同金额 (元)</label>
                  <input
                    type="number"
                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                    placeholder="请输入合同金额"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                {!editing && (
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">关联线索</label>
                    <select
                      className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                      value={leadId}
                      onChange={(e) => setLeadId(e.target.value)}
                    >
                      <option value="">不关联线索</option>
                      {leadItems.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}（{l.phone || '无电话'}）
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="col-span-2">
                  <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">服务项目（每行一项）</label>
                  <textarea
                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[80px]"
                    placeholder={'例如：\n客餐厅地砖铺贴\n厨卫墙砖铺贴'}
                    value={itemsText}
                    onChange={(e) => setItemsText(e.target.value)}
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">CDS 交付编号</label>
                  <input
                    type="text"
                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                    placeholder="选填"
                    value={cdsDeliveryId}
                    onChange={(e) => setCdsDeliveryId(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <div className="p-8 bg-slate-50 flex gap-4">
              <button
                onClick={onClose}
                className="flex-1 py-3 text-sm font-bold text-slate-500 hover:text-slate-700"
              >
                取消
              </button>
              <button
                onClick={handleSubmit}
                disabled={!customerName.trim() || saving}
                className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50 shadow-lg shadow-blue-500/20"
              >
                {saving ? '保存中...' : editing ? '保存修改' : '确认创建'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
