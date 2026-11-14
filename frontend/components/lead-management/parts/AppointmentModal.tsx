import { motion } from 'motion/react';
import type { LeadRecord } from '../../../store/leads';

export interface AppointmentData {
  date: string;
  time: string;
  location: string;
  notes: string;
}

interface Props {
  lead: LeadRecord;
  data: AppointmentData;
  setData: React.Dispatch<React.SetStateAction<AppointmentData>>;
  onClose: () => void;
  onConfirm: () => void;
}

export default function AppointmentModal({ lead, data, setData, onClose, onConfirm }: Props) {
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
          <h3 className="text-xl font-bold text-slate-900">发起预约申请</h3>
          <p className="text-sm text-slate-500 mt-1">为客户 {lead.name} 安排到店或上门服务</p>
        </div>
        <div className="p-8 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约日期</label>
              <input
                type="date"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={data.date}
                onChange={(e) => setData((d) => ({ ...d, date: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约时间</label>
              <input
                type="time"
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={data.time}
                onChange={(e) => setData((d) => ({ ...d, time: e.target.value }))}
              />
            </div>
            <div className="col-span-2">
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约地点</label>
              <select
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                value={data.location}
                onChange={(e) => setData((d) => ({ ...d, location: e.target.value }))}
              >
                <option value="门店">门店接待</option>
                <option value="客户家">上门量尺</option>
                <option value="其他">其他地点</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">预约备注</label>
              <textarea
                className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 min-h-[80px]"
                placeholder="记录客户特殊要求..."
                value={data.notes}
                onChange={(e) => setData((d) => ({ ...d, notes: e.target.value }))}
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
            disabled={!data.date || !data.time}
            className="flex-1 py-3 bg-purple-600 text-white rounded-xl text-sm font-bold hover:bg-purple-700 disabled:opacity-50 shadow-lg shadow-purple-500/20"
          >
            确认预约并建档
          </button>
        </div>
      </motion.div>
    </div>
  );
}
