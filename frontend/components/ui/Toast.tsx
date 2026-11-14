import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn, uid } from '@/lib/utils';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

interface ToastState {
  items: ToastItem[];
  push: (tone: ToastTone, message: string) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (tone, message) => {
    const id = uid('toast');
    set((s) => ({ items: [...s.items, { id, tone, message }] }));
    setTimeout(() => {
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    }, 3200);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
}));

export const toast = {
  success: (m: string) => useToastStore.getState().push('success', m),
  error: (m: string) => useToastStore.getState().push('error', m),
  info: (m: string) => useToastStore.getState().push('info', m),
};

const TONE_STYLE = {
  success: 'border-brand-200 bg-white text-slate-800',
  error: 'border-red-200 bg-white text-slate-800',
  info: 'border-slate-200 bg-white text-slate-800',
};

const TONE_ICON = {
  success: <CheckCircle2 size={16} className="text-brand-600" />,
  error: <AlertTriangle size={16} className="text-red-500" />,
  info: <Info size={16} className="text-blue-500" />,
};

export function ToastHost() {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2 w-[320px]">
      {items.map((item) => (
        <div
          key={item.id}
          className={cn(
            'flex items-start gap-2.5 px-3.5 py-3 rounded-xl border shadow-lg',
            TONE_STYLE[item.tone]
          )}
        >
          <span className="mt-0.5">{TONE_ICON[item.tone]}</span>
          <span className="flex-1 text-xs leading-5 break-all">{item.message}</span>
          <button
            onClick={() => dismiss(item.id)}
            className="text-slate-300 hover:text-slate-500 transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
