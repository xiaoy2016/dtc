/**
 * 通用二次确认弹窗 —— 线上运营模块内复用（删除排期 / AI 生成覆盖草稿 / 关闭未保存弹窗等）。
 * 不点按钮不关闭（遮罩不可点），避免误操作静默通过。
 */
import { AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** danger = 红色确认键（删除类操作） */
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  tone = 'default',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-slate-100 p-6"
          >
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                  tone === 'danger' ? 'bg-rose-50 text-rose-500' : 'bg-amber-50 text-amber-500'
                )}
              >
                <AlertTriangle size={18} />
              </div>
              <div className="min-w-0">
                <h4 className="font-bold text-slate-900 text-sm">{title}</h4>
                <p className="text-xs text-slate-500 mt-1.5 leading-5 whitespace-pre-line">{message}</p>
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button
                onClick={onCancel}
                className="flex-1 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition-all"
              >
                {cancelText}
              </button>
              <button
                onClick={onConfirm}
                autoFocus
                className={cn(
                  'flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-white transition-all',
                  tone === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                )}
              >
                {confirmText}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
