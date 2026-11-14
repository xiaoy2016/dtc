import { motion } from 'motion/react';
import type { LeadGrade, LeadSource } from '@/types';
import { SOURCE_OPTIONS_FOR_CREATE, SOURCE_CREATE_LABELS } from '../Common';

export interface NewLeadData {
  name: string;
  phone: string;
  source: LeadSource;
  grade: LeadGrade;
  demand: string;
  budget: number;
}

interface Props {
  data: NewLeadData;
  setData: React.Dispatch<React.SetStateAction<NewLeadData>>;
  onClose: () => void;
  onConfirm: () => void;
}

export default function CreateLeadModal({ data, setData, onClose, onConfirm }: Props) {
  return (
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
          <h3 className="text-xl font-bold text-slate-900">手动录入线索</h3>
          <p className="text-sm text-slate-500 mt-1">录入新的潜在客户信息</p>
        </div>
        <div className="p-8 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">客户姓名</label>
              <input
                type="text"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                placeholder="请输入姓名"
                value={data.name}
                onChange={(e) => setData((d) => ({ ...d, name: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">联系电话</label>
              <input
                type="tel"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                placeholder="请输入电话"
                value={data.phone}
                onChange={(e) => setData((d) => ({ ...d, phone: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">来源类型</label>
              <select
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={data.source}
                onChange={(e) => setData((d) => ({ ...d, source: e.target.value as LeadSource }))}
              >
                {SOURCE_OPTIONS_FOR_CREATE.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_CREATE_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">意向分级</label>
              <select
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={data.grade}
                onChange={(e) => setData((d) => ({ ...d, grade: e.target.value as LeadGrade }))}
              >
                <option value="A">A 级 (高意向)</option>
                <option value="B">B 级 (中意向)</option>
                <option value="C">C 级 (低意向)</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">装修需求</label>
              <textarea
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[80px]"
                placeholder="例如：三室两厅，现代简约风格..."
                value={data.demand}
                onChange={(e) => setData((d) => ({ ...d, demand: e.target.value }))}
              />
            </div>
            <div className="col-span-2">
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预算范围 (元)</label>
              <input
                type="number"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                placeholder="请输入预估金额"
                value={data.budget || ''}
                onChange={(e) => setData((d) => ({ ...d, budget: Number(e.target.value) }))}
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
            onClick={onConfirm}
            disabled={!data.name || !data.phone}
            className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50 shadow-lg shadow-blue-500/20"
          >
            确认录入
          </button>
        </div>
      </motion.div>
    </div>
  );
}
