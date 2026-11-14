/**
 * 获客执行台（v1.0 独立模块 · doc5）
 *
 * 模块自带子导航，围绕「渠道评论」闭环：
 *   回复匹配   —— 功能 1：浏览评论 → AI 匹配合适的回复话术 → 复制/标记
 *   需求与证据 —— 功能 2：AI 推测需求 → 截图留存 → 建联/转线索
 *   跟进台     —— 功能 2 收口：到期/逾期跟进提醒与完结
 *   执行流     —— doc4 挖掘管线时间线（总控与确认队列保留在页顶）
 */
import { useEffect, useState } from 'react';
import { MessageSquareReply, Radar, AlarmClock, ListTodo, PanelRight } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import ControlBar from './parts/ControlBar';
import CaptchaAssist from './parts/CaptchaAssist';
import EmbedBrowser from './parts/EmbedBrowser';
import ConfirmQueue from './parts/ConfirmQueue';
import RunTimeline from './parts/RunTimeline';
import CommentExplorer from './parts/CommentExplorer';
import FollowUpDesk from './parts/FollowUpDesk';
import { cn } from '@/lib/utils';

type SubTab = 'reply' | 'demand' | 'followup' | 'run';

const SUB_TABS: Array<{ id: SubTab; label: string; icon: typeof Radar }> = [
  { id: 'reply', label: '回复匹配', icon: MessageSquareReply },
  { id: 'demand', label: '需求与证据', icon: Radar },
  { id: 'followup', label: '跟进台', icon: AlarmClock },
  { id: 'run', label: '执行流', icon: ListTodo },
];

export default function MiningWorkbench() {
  const [tab, setTab] = useState<SubTab>('reply');
  const { load, items, dueFollowups, loadDueFollowups } = useMiningStore();
  const browserOpen = useEmbedBrowser((s) => s.open);
  const openHosted = useEmbedBrowser((s) => s.openHosted);
  const endHosted = useEmbedBrowser((s) => s.endHosted);

  // 模块挂载即加载评论线索 + 到期跟进（子导航徽标计数）
  useEffect(() => {
    void load({});
    void loadDueFollowups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 挖掘/互动自动化的执行现场（内嵌模式）：主进程挂载/摘除视图时同步托管态
  useEffect(() => {
    if (!bridge.isElectron) return;
    const offAttach = bridge.on('embed-host:attach', (payload) => {
      const p = payload as { title?: string } | null;
      openHosted(p?.title);
    });
    const offDetach = bridge.on('embed-host:detach', () => endHosted());
    return () => {
      offAttach();
      offDetach();
      // 卸载兜底：切走模块页签时 detach 事件无人接收，托管态会永久卡死
      // （浏览器列停在执行现场占位、地址栏/快捷入口全部禁用）——与 B2bWorkbench 同兜底
      endHosted();
    };
  }, [openHosted, endHosted]);

  const newCount = items.filter((i) => i.stage === 'New').length;
  const badges: Partial<Record<SubTab, number>> = {
    reply: newCount,
    demand: items.filter((i) => i.intentScore >= 55 && (i.stage === 'New' || i.stage === 'Replied')).length,
    followup: dueFollowups.length,
  };

  // 浏览器列常驻（可收起）：显示 = 双列布局，收起 = 单列
  const panelOpen = browserOpen;

  return (
    <div
      className={cn(
        'flex gap-4 items-start',
        panelOpen ? 'w-full flex-col lg:flex-row' : 'max-w-5xl mx-auto flex-col'
      )}
    >
      {/* 左列：获客执行台 */}
      <div className="flex flex-col gap-4 flex-1 min-w-0 w-full">
        {/* 验证码人工协助：巡航暂停时置顶展示现场截图 + OCR + 恢复操作 */}
        <CaptchaAssist />
        <ControlBar />

        {/* 模块子导航 + 浏览器列开关 */}
        <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex items-center gap-1">
          {SUB_TABS.map((t) => {
            const Icon = t.icon;
            const badge = badges[t.id] ?? 0;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'relative flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-all',
                  tab === t.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
                )}
              >
                <Icon size={15} />
                {t.label}
                {badge > 0 && (
                  <span
                    className={cn(
                      'text-[10px] px-1.5 py-0.5 rounded-full font-bold',
                      tab === t.id ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-600'
                    )}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
          <div className="flex-1" />
          <button
            onClick={() => useEmbedBrowser.getState().toggleBrowser()}
            title={browserOpen ? '收起浏览器列' : '展开浏览器列'}
            className={cn(
              'flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-all',
              browserOpen
                ? 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
                : 'text-blue-600 hover:bg-blue-50'
            )}
          >
            <PanelRight size={15} />
            浏览器
          </button>
        </div>

        {tab === 'reply' && <CommentExplorer mode="reply" />}
        {tab === 'demand' && <CommentExplorer mode="demand" />}
        {tab === 'followup' && <FollowUpDesk />}
        {tab === 'run' && (
          <div className="flex flex-col gap-4">
            <ConfirmQueue />
            <RunTimeline />
          </div>
        )}
      </div>

      {/* 右列：常驻浏览器列（自由浏览 / 打开原帖 / 挖掘互动执行现场，不弹独立窗口） */}
      {panelOpen && (
        <div className="w-full lg:w-[52%] xl:w-[55%] shrink-0 lg:sticky lg:top-2">
          <EmbedBrowser />
        </div>
      )}
    </div>
  );
}
