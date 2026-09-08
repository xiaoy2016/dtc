import { useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import TabNav from '@/components/TabNav';
import { ToastHost } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import Dashboard from '@/components/Dashboard';
import LeadManagement from '@/components/LeadManagement';
import LTCManagement from '@/components/LTCManagement';
import OnlineOps from '@/components/online-ops';
import ServiceTracking from '@/components/ServiceTracking';
import Acquisition from '@/features/acquisition';
import ChannelConfig from '@/features/channel-config';
import PublishCenter from '@/features/publish';
import SettingsView from '@/features/settings';
import IndustryWelcome from '@/features/onboarding/IndustryWelcome';
import { useSettingsStore } from '@/store/settings';

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const industry = useSettingsStore((s) => s.settings.industry);

  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return <Dashboard />;
      case 'leads':
        return <LeadManagement />;
      case 'ltc':
        return <LTCManagement />;
      case 'channel-config':
        return (
          <ErrorBoundary label="渠道配置">
            <ChannelConfig />
          </ErrorBoundary>
        );
      case 'marketing':
        return (
          <ErrorBoundary label="线上运营">
            <OnlineOps onNavigateAcquisition={() => setActiveTab('acquisition')} />
          </ErrorBoundary>
        );
      case 'tickets':
        return <ServiceTracking />;
      case 'acquisition':
        return <Acquisition />;
      case 'publish':
        return (
          <ErrorBoundary label="投放中心">
            <PublishCenter />
          </ErrorBoundary>
        );
      case 'settings':
        return <SettingsView />;
      default:
        return <Dashboard />;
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
