import AgentConversation from './AgentConversation';

/**
 * 获客 Agent 面板（v0.4 T-DL-002 运营 UI 下线后的默认落地页）
 *
 * 原「左对话 + 右 PDCA 工具视图」分栏中的日历/工单/复盘视图已随内容运营域删除，
 * Agent 对话面板成为唯一内容区；确认卡（FR-A6）等会话基建保留，供 T-AC-007
 * 获客写工具组复用。
 */
export default function OpsAgentPanel({ onNavigateSettings }: { onNavigateSettings?: () => void }) {
  return (
    <div className="flex justify-center w-full">
      <AgentConversation onNavigateSettings={onNavigateSettings} />
    </div>
  );
}
