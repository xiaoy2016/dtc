import { useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import TabNav from '@/components/TabNav';
import { ToastHost } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import LeadManagement from '@/components/lead-management';
import LTCManagement from '@/components/ltc-conversion';
import ServiceTracking from '@/components/service-tracking';
import OpsConsole from '@/components/ops-console';
import CollectHistory from '@/components/collect-history';

/**
 * v11：AI 助手与设置页已移除（职责移交 WorkBuddy，经 MCP 完整操控客户端）。
 * v2026-12：评论复核页升级为「执行台」（采集任务 + 数据溯源，默认落地页）；
 * 分工：DTC 只采集+存储+打标，线索由 WorkBuddy 分析写入。执行台流程末端可跳转线索管理。
 * 行业选择引导已删除（获客意图驱动，不做静态行业预设）。
 */
export default function App() {
  const [activeTab, setActiveTab] = useState('ops-console');

  const renderContent = () => {
    switch (activeTab) {
      case 'leads':
        return (
          <ErrorBoundary label="线索管理">
            <LeadManagement />
          </ErrorBoundary>
        );
      case 'ltc':
        return <LTCManagement />;
      case 'tickets':
        return <ServiceTracking />;
      case 'collect-history':
        return (
          <ErrorBoundary label="采集历史">
            <CollectHistory />
          </ErrorBoundary>
        );
      case 'ops-console':
      default:
        return (
          <ErrorBoundary label="执行台">
            <OpsConsole onNavigate={setActiveTab} />
          </ErrorBoundary>
        );
    }
  };

  return (
    <>
      <AppShell>
        <TabNav activeTab={activeTab} setActiveTab={setActiveTab}>
          {renderContent()}
        </TabNav>
      </AppShell>
      <ToastHost />
    </>
  );
}
