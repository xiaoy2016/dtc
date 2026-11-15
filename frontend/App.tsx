import { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import TabNav from '@/components/TabNav';
import { ToastHost } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import LeadManagement from '@/components/lead-management';
import LTCManagement from '@/components/ltc-conversion';
import OpsAgentPanel from '@/components/online-ops/agent/OpsAgentPanel';
import ServiceTracking from '@/components/service-tracking';
import Acquisition from '@/components/acquisition';
import B2bWorkbench from '@/components/b2b/B2bWorkbench';
import MiningWorkbench from '@/components/mining';
import AccountsView from '@/components/accounts';
import SettingsView from '@/components/settings';
import IndustryWelcome from '@/components/onboarding/IndustryWelcome';
import { useSettingsStore } from '@/store/settings';

export default function App() {
  const [activeTab, setActiveTab] = useState('marketing');
  const industry = useSettingsStore((s) => s.settings.industry);

  /* 启动即完成 API Key 的存量迁移与状态同步，保证任何页面都能拿到正确的配置态 */
  const migrateLegacyApiKey = useSettingsStore((s) => s.migrateLegacyApiKey);
  const loadKeyStatus = useSettingsStore((s) => s.loadKeyStatus);

  useEffect(() => {
    void (async () => {
      await migrateLegacyApiKey();
      await loadKeyStatus();
    })();
  }, [migrateLegacyApiKey, loadKeyStatus]);

  const renderContent = () => {
    /* v0.4 T-DL-002：Agent 对话面板为默认落地页（运营看板/工具视图已下线） */
    const marketingView = (
      <ErrorBoundary label="获客助手">
        <OpsAgentPanel onNavigateSettings={() => setActiveTab('settings')} />
      </ErrorBoundary>
    );
    switch (activeTab) {
      case 'marketing':
        return marketingView;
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
      case 'acquisition':
        return (
          <ErrorBoundary label="B端获客">
            <B2bWorkbench />
          </ErrorBoundary>
        );
      case 'mining':
        return (
          <ErrorBoundary label="获客执行台">
            <MiningWorkbench />
          </ErrorBoundary>
        );
      case 'accounts':
        return (
          <ErrorBoundary label="采集账号">
            <AccountsView onGoAgent={() => setActiveTab('marketing')} />
          </ErrorBoundary>
        );
      case 'settings':
        return <SettingsView />;
      default:
        return marketingView;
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
