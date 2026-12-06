import { useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import TabNav from '@/components/TabNav';
import { ToastHost } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import LeadManagement from '@/components/lead-management';
import LTCManagement from '@/components/ltc-conversion';
import ServiceTracking from '@/components/service-tracking';
import CommentRpaWorkbench from '@/components/comment-rpa';
import IndustryWelcome from '@/components/onboarding/IndustryWelcome';
import { useSettingsStore } from '@/store/settings';

/**
 * v11：AI 助手与设置页已移除（职责移交 WorkBuddy，经 MCP 完整操控客户端）。
 * v2026-12：采集账号页随账号浏览器域删除；默认落地页 = 线索管理。
 */
export default function App() {
  const [activeTab, setActiveTab] = useState('leads');
  const industry = useSettingsStore((s) => s.settings.industry);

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
      case 'comment-rpa':
      default:
        return (
          <ErrorBoundary label="评论复核">
            <CommentRpaWorkbench />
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
      {/* 进入系统时未选择行业则先选择 */}
      {!industry && <IndustryWelcome />}
    </>
  );
}
