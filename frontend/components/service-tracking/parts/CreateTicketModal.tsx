import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { TicketType } from '@/store/tickets';
import { TICKET_TYPE_LABELS } from '@/lib/labels';

interface NewTicketDraft {
  type: TicketType;
  customerName: string;
  customerPhone: string;
  assignedTo: string;
}

interface Props {
  open: boolean;
  draft: NewTicketDraft;
  setDraft: (d: NewTicketDraft) => void;
  staffMembers: { name: string; role: string }[];
  onClose: () => void;
  onCreate: () => void;
}

/**
 * 发起服务任务弹窗（服务追踪）。
 * 服务类型选项取自 labels 唯一标签；本机单用户自用，负责人只有「我」。
 */
const CreateTicketModal: React.FC<Props> = ({
  open,
  draft,
  setDraft,
  staffMembers,
  onClose,
  onCreate,
}) => (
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
            <h3 className="text-xl font-bold text-slate-900">发起服务任务</h3>
            <p className="text-sm text-slate-500 mt-1">为特定线索或客户创建业务执行任务</p>
          </div>
          <div className="p-8 space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">服务类型</label>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(TICKET_TYPE_LABELS).slice(1, 5).map(([key, value]) => (
                    <button
                      key={key}
                      onClick={() => setDraft({ ...draft, type: key as TicketType })}
                      className={`p-3 rounded-xl border-2 text-left transition-all ${draft.type === key ? 'border-blue-600 bg-blue-50' : 'border-slate-100 hover:border-slate-200'}`}
                    >
                      <span className={`text-xs font-bold block ${draft.type === key ? 'text-blue-600' : 'text-slate-600'}`}>{value}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">客户姓名</label>
                <input
                  type="text"
                  className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                  value={draft.customerName}
                  onChange={(e) => setDraft({ ...draft, customerName: e.target.value })}
                  placeholder="张先生"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">联系电话</label>
                <input
                  type="text"
                  className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                  value={draft.customerPhone}
                  onChange={(e) => setDraft({ ...draft, customerPhone: e.target.value })}
                  placeholder="13800000000"
                />
              </div>
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">负责人</label>
                <select
                  className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600"
                  value={draft.assignedTo}
                  onChange={(e) => setDraft({ ...draft, assignedTo: e.target.value })}
                >
                  <option value="">选择员工</option>
                  {staffMembers.map(s => (
                    <option key={s.name} value={s.name}>{s.name}</option>
                  ))}
                </select>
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
              onClick={onCreate}
              disabled={!draft.customerName || !draft.assignedTo}
              className="flex-1 py-3 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800 disabled:opacity-50 shadow-lg shadow-slate-200"
            >
              确认发起
            </button>
          </div>
        </motion.div>
      </div>
    )}
  </AnimatePresence>
);

export default CreateTicketModal;
