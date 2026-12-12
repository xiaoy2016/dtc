import { useEffect, useState } from 'react';
import { Minus, Square, X } from 'lucide-react';
import { bridge, isElectron } from '@/lib/bridge';
import type { AppInfo } from '../../../client/shared/contract/common';
import { cn } from '@/lib/utils';

export function useAppInfo() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void bridge.getAppInfo().then(setInfo);
  }, []);
  return info;
}

function WindowControls() {
  if (!isElectron) return null;
  const buttons = [
    { icon: Minus, action: () => bridge.window.minimize() },
    { icon: Square, action: () => bridge.window.toggleMaximize() },
    { icon: X, action: () => bridge.window.close() },
  ];
  return (
    <div className="no-drag flex items-center">
      {buttons.map(({ icon: Icon, action }, i) => (
        <button
          key={i}
          onClick={action}
          className="w-11 h-9 flex items-center justify-center text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors"
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}

/**
 * 桌面端窗口外壳：只负责标题栏（可拖拽 + 窗口控制），
 * 下方内容区整体交给业务导航（TabNav）自行布局。
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const info = useAppInfo();
  const isMac = info ? info.platform === 'darwin' : true;

  return (
    <div className="h-full w-full flex flex-col bg-slate-50 overflow-hidden">
      <header
        className={cn(
          'drag-region h-11 shrink-0 flex items-center bg-white/90 backdrop-blur border-b border-slate-200',
          isMac && 'pl-[78px]'
        )}
      >
        <div className="flex items-center gap-2 px-4">
          <span className="text-xs font-semibold text-slate-800">智客 DTC</span>
          <span className="text-[11px] text-slate-400">DTC 客户运营管理平台</span>
        </div>

        <div className="flex-1" />

        <WindowControls />
      </header>

      <div className="flex-1 min-h-0">{children}</div>
    </div>
  );
}
