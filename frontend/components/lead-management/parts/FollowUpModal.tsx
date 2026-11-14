import { motion } from 'motion/react';
import type { LeadRecord, LeadGrade } from '../../../store/leads';

interface Props {
  lead: LeadRecord;
  note: string;
  setNote: (v: string) => void;
  nextDate: string;
  setNextDate: (v: string) => void;
  updatedGrade: LeadGrade | '';
  setUpdatedGrade: (v: LeadGrade | '') => void;
  onClose: () => void;
  onConfirm: () => void;
}

export default function FollowUpModal({
  lead,
  note,
  setNote,
  nextDate,
  setNextDate,
  updatedGrade,
  setUpdatedGrade,
  onClose,
  onConfirm,
}: Props) {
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
          <h3 className="text-xl font-bold text-slate-900">录入跟进记录</h3>
          <p className="text-sm text-slate-500 mt-1">记录与客户 {lead.name} 的最新沟通情况</p>
        </div>
        <div className="p-8 space-y-6">
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">跟进内容</label>
            <textarea
              className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[120px]"
              placeholder="请输入沟通详情、客户反馈等..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">意向分级更新</label>
              <select
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={updatedGrade}
                onChange={(e) => setUpdatedGrade(e.target.value as LeadGrade)}
              >
                <option value="">保持当前 ({lead.grade}级)</option>
                <option value="A">A 级 (高意向)</option>
                <option value="B">B 级 (中意向)</option>
                <option value="C">C 级 (低意向)</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">下次跟进日期</label>
              <input
                type="date"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={nextDate}
                onChange={(e) => setNextDate(e.target.value)}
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
            disabled={!note}
            className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50 shadow-lg shadow-blue-500/20"
          >
            提交跟进
          </button>
        </div>
      </motion.div>
    </div>
  );
}
