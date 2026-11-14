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
import ChannelConfig from '@/components/channel-config';
import PublishCenter from '@/components/publish';
import SettingsView from '@/components/settings';
import IndustryWelcome from '@/components/onboarding/IndustryWelcome';
import { useSettingsStore } from '@/store/settings';
import { useOpsTicketsStore, useOpsTickets } from '@/store/ops-tickets';
import { useNotificationsStore } from '@/store/notifications';
import { todayStr } from '@/store/online-ops';

export default function App() {
  const [activeTab, setActiveTab] = useState('marketing');
  const industry = useSettingsStore((s) => s.settings.industry);

  /* 启动即拉取运营工单，并把「今日待完成」推送到消息中心 + 系统通知 */
  const loadOpsTickets = useOpsTicketsStore((s) => s.load);
  const opsTickets = useOpsTickets();
  const syncNotifications = useNotificationsStore((s) => s.syncFromTickets);

  useEffect(() => {
    void loadOpsTickets();
  }, [loadOpsTickets]);

  /* 启动即完成 API Key 的存量迁移与状态同步，保证任何页面都能拿到正确的配置态 */
  const migrateLegacyApiKey = useSettingsStore((s) => s.migrateLegacyApiKey);
  const loadKeyStatus = useSettingsStore((s) => s.loadKeyStatus);

  useEffect(() => {
    void (async () => {
      await migrateLegacyApiKey();
      await loadKeyStatus();
    })();
  }, [migrateLegacyApiKey, loadKeyStatus]);

  useEffect(() => {
    if (opsTickets.length) {
      syncNotifications(opsTickets, todayStr());
    }
  }, [opsTickets, syncNotifications]);

  const renderContent = () => {
    /* v0.2 M3：线上运营 Agent 面板接管默认页（运营看板已于 M1 下线） */
    const marketingView = (
      <ErrorBoundary label="线上运营">
        <OpsAgentPanel
          onNavigateAcquisition={() => setActiveTab('acquisition')}
          onNavigateSettings={() => setActiveTab('settings')}
        />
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
      case 'channel-config':
        return (
          <ErrorBoundary label="渠道配置">
            <ChannelConfig />
          </ErrorBoundary>
        );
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
      case 'publish':
        return (
          <ErrorBoundary label="投放中心">
            <PublishCenter />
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
