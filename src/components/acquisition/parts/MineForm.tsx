import React from 'react';
import { Radar, Send } from 'lucide-react';
import { EMPTY_MINE_FORM, type MineFormState } from '../shared';

interface Props {
  form: MineFormState;
  setForm: React.Dispatch<React.SetStateAction<MineFormState>>;
  onSubmit: () => void;
  busy?: boolean;
}

export default function MineForm({ form, setForm, onSubmit, busy }: Props) {
  const disabled = (!form.industry.trim() && !form.keywords.trim()) || busy;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-violet-600">
        <Radar size={13} />
        面向 B 端客户挖掘
      </div>
      <div className="space-y-1.5">
        <input
          value={form.industry}
          onChange={(e) => setForm((f) => ({ ...f, industry: e.target.value }))}
          placeholder="目标行业/领域（如 建材、装修公司）"
          className="w-full rounded-lg bg-slate-50 border border-slate-100 px-2.5 h-8 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
        />
        <input
          value={form.region}
          onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))}
          placeholder="目标地区（如 佛山、广州）"
          className="w-full rounded-lg bg-slate-50 border border-slate-100 px-2.5 h-8 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
        />
        <input
          value={form.keywords}
          onChange={(e) => setForm((f) => ({ ...f, keywords: e.target.value }))}
          placeholder="关键词/产品（如 瓷砖采购、工程订单）"
          className="w-full rounded-lg bg-slate-50 border border-slate-100 px-2.5 h-8 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
        />
        <input
          value={form.customerType}
          onChange={(e) => setForm((f) => ({ ...f, customerType: e.target.value }))}
          placeholder="客户类型偏好（如 设计工作室、经销商）"
          className="w-full rounded-lg bg-slate-50 border border-slate-100 px-2.5 h-8 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
        />
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400 shrink-0">挖掘数量</span>
          <input
            type="number"
            min={1}
            max={30}
            value={form.quantity}
            onChange={(e) => setForm((f) => ({ ...f, quantity: Number(e.target.value) }))}
            className="flex-1 rounded-lg bg-slate-50 border border-slate-100 px-2.5 h-8 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
          />
          <span className="text-[10px] text-slate-400 shrink-0">条（1-30）</span>
        </div>
      </div>
      <p className="text-[10px] text-slate-400 leading-4">
        AI 将依据条件主动挖掘 B 端线索，并自动剔除线索池中已存在的客户。
      </p>
      <button
        onClick={onSubmit}
        disabled={disabled}
        className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        <Radar size={13} />
        开始挖掘
      </button>
    </div>
  );
}

export { EMPTY_MINE_FORM };
