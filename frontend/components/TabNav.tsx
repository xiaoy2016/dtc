import React from 'react';
import {
  UserPlus,
  FileText,
  Ticket,
  Building2,
  ScanSearch,
} from 'lucide-react';
import { NavItem } from '../types';
import { cn } from '@/lib/utils';
import { motion } from 'motion/react';
import { useSettingsStore } from '@/store/settings';
import NotificationCenter from './layout/NotificationCenter';

interface TabNavProps {
  children: React.ReactNode;
  activeTab: string;
  setActiveTab: (tab: string) => void;
}

/**
 * 模块 Tab 清单（v11 契约：客户端仅保留 4 个执行型 tab）。
 * AI 助手与设置已移交 WorkBuddy（经 MCP 完整操控，见 工作流/v11/03-设计方案.md）；
 * 采集账号页已随账号浏览器域删除（唯一采集通道 = 用户本地 Chrome + MV3 扩展）。
 */
export const TABS: NavItem[] = [
  { id: 'comment-rpa', label: '评论复核', icon: ScanSearch },
  { id: 'leads', label: '线索管理', icon: UserPlus },
  { id: 'tickets', label: '服务追踪', icon: Ticket },
  { id: 'ltc', label: 'LTC 转化', icon: FileText },
];

export default function TabNav({ children, activeTab, setActiveTab }: TabNavProps) {
  const industry = useSettingsStore((s) => s.settings.industry);
  return (
    <div className="flex flex-col h-full bg-[#F8FAFC] text-slate-900 font-sans">
      {/* 模块 Tab 导航 */}
      <nav className="bg-white border-b border-slate-200 px-8 shrink-0 w-full">
        <div className="flex items-center justify-between h-14 w-full">
          <div className="flex items-center h-full">
            <div className="flex items-center gap-1 h-full">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={cn(
                    'relative h-full px-4 flex items-center gap-2 transition-all duration-200 group',
                    activeTab === item.id ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
                  )}
                >
                  <item.icon
                    size={16}
                    className={cn(
                      'transition-colors',
                      activeTab === item.id
                        ? 'text-blue-600'
                        : 'text-slate-400 group-hover:text-slate-600'
                    )}
                  />
                  <span className="font-medium text-sm whitespace-nowrap">{item.label}</span>
                  {activeTab === item.id && (
                    <motion.div
                      layoutId="activeTab"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600"
                    />
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <NotificationCenter onNavigate={setActiveTab} />
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-100">
              <Building2 size={14} className="text-slate-400" />
              <span className="text-xs text-slate-500">所属行业</span>
              <span className="text-xs font-medium text-slate-800">{industry || '未设置'}</span>
            </div>
          </div>
        </div>
      </nav>

      {/* 内容区（留白收窄：给获客执行台等宽内容模块让出更多空间） */}
      <main className="flex-1 overflow-y-auto w-full">
        <div className="p-4 w-full">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {children}
          </motion.div>
        </div>
      </main>
    </div>
  );
}
