import { useState } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import OnlineOps, { type OpsToolView } from '../index';
import AgentConversation from './AgentConversation';

/**
 * 线上运营 Agent 面板（v0.2 M3 · T1 骨架）
 *
 * 布局（设计文档 design/01-运营Agent设计.md §5.1）：
 * - 左：Agent 对话区（欢迎态快照 + 快捷指令；对话流在 T4/T5 接入）
 * - 右：PDCA 工具视图区（复用 OnlineOps 嵌入模式，日历/工单/复盘）
 * - 宽屏左右分栏（对话 380px / 视图自适应），窄屏上下堆叠；对话区可收起全屏看视图
 *
 * 视图导航：对话区快捷指令与后续 Agent「视图卡片」通过受控 activeTab
 * 驱动 OnlineOps 切换工具视图（§5.4 跨视图导航的最小实现）。
 */
export default function OpsAgentPanel({
  onNavigateAcquisition,
}: {
  onNavigateAcquisition?: () => void;
}) {
  const [convOpen, setConvOpen] = useState(true);
  const [view, setView] = useState<OpsToolView>('calendar');

  if (!convOpen) {
    return (
      <div className="flex items-start gap-3">
        <button
          onClick={() => setConvOpen(true)}
          className="inline-flex items-center gap-2 px-3 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold shadow-md hover:bg-slate-700 transition-colors shrink-0"
        >
          <PanelLeftOpen size={14} />
          运营助手
        </button>
        <div className="flex-1 min-w-0">
          <OnlineOps
            embedded
            activeTab={view}
            onTabChange={setView}
            onNavigateAcquisition={onNavigateAcquisition}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row items-start gap-4">
      <AgentConversation
        activeView={view}
        onNavigateView={setView}
        onCollapse={() => setConvOpen(false)}
      />
      <div className="flex-1 min-w-0 w-full">
        <OnlineOps
          embedded
          activeTab={view}
          onTabChange={setView}
          onNavigateAcquisition={onNavigateAcquisition}
        />
      </div>
    </div>
  );
}
