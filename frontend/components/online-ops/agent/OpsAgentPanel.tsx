import { useEffect, useRef, useState } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import OnlineOps, { type OpsToolView } from '../index';
import AgentConversation from './AgentConversation';
import { setAgentNavigateHandler, askAboutSchedule } from '@/services/ops-agent';
import type { ScheduleItem } from '@/types';

/**
 * 线上运营 Agent 面板（v0.3 M3 · T1 骨架 + T4-T7 对话闭环）
 *
 * 布局（设计文档 design/01-运营Agent设计.md §5.1）：
 * - 左：Agent 对话区（欢迎态快照 + 快捷指令 + 对话流 + 确认卡）
 * - 右：PDCA 工具视图区（复用 OnlineOps 嵌入模式，日历/工单/复盘）
 * - 宽屏左右分栏（对话 380px / 视图自适应），窄屏上下堆叠；对话区可收起全屏看视图
 *
 * 导航与引用（FR-D，设计 §5.4）：
 * - 正向：Agent 视图卡片/回执卡/排期卡点击 → 切工具视图并定位高亮
 * - 反向：工具视图排期上点「问问 Agent」→ 上下文带入对话
 */
export default function OpsAgentPanel({
  onNavigateAcquisition,
  onNavigateSettings,
}: {
  onNavigateAcquisition?: () => void;
  onNavigateSettings?: () => void;
}) {
  const [convOpen, setConvOpen] = useState(true);
  const [view, setView] = useState<OpsToolView>('calendar');
  /** Agent 跳转定位的排期（日历高亮 + 滚动到位） */
  const [focusScheduleId, setFocusScheduleId] = useState<string | undefined>(undefined);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Agent 服务层的 navigate 工具回调注册到面板导航（卸载时注销） */
  useEffect(() => {
    setAgentNavigateHandler((target) => {
      setView(target.view);
      if (target.focusScheduleId) {
        setFocusScheduleId(target.focusScheduleId);
      }
    });
    return () => setAgentNavigateHandler(null);
  }, []);

  /** 对话区导航：切视图 + 定位；定位后 8s 自动清除高亮 */
  const navigateView = (target: OpsToolView, focusScheduleId?: string) => {
    setConvOpen(true);
    setView(target);
    if (focusScheduleId) {
      setFocusScheduleId(focusScheduleId);
      if (focusTimer.current) clearTimeout(focusTimer.current);
      focusTimer.current = setTimeout(() => setFocusScheduleId(undefined), 8000);
    }
  };

  /** 反向引用：工具视图排期 → 对话（FR-D2） */
  const handleAskAgent = (item: ScheduleItem) => {
    setConvOpen(true);
    void askAboutSchedule(item);
  };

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
            focusScheduleId={focusScheduleId}
            onAskAgent={handleAskAgent}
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
        onNavigateView={navigateView}
        onCollapse={() => setConvOpen(false)}
        onNavigateSettings={onNavigateSettings}
      />
      <div className="flex-1 min-w-0 w-full">
        <OnlineOps
          embedded
          activeTab={view}
          onTabChange={setView}
          focusScheduleId={focusScheduleId}
          onAskAgent={handleAskAgent}
          onNavigateAcquisition={onNavigateAcquisition}
        />
      </div>
    </div>
  );
}
