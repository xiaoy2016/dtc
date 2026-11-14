/**
 * 总控条（手动两步模式）：
 *   第 1 步 —— 在右侧浏览器列手动打开目标页面（视频评论区/笔记页等）；
 *   第 2 步 —— 点「开始挖掘」，直接对当前页面做 滚动浏览 → 截图 → OCR → AI 分析。
 * 自动化等级只影响互动发送（评论回复/私信），采集与 AI 分析始终自动执行。
 */
import { useEffect, useState } from 'react';
import { Play, Square, Radar, FlaskConical, Globe } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { useEmbedBrowser } from '@/store/embed-browser';
import { PUBLIC_PLATFORM_LABELS, detectMiningPlatform } from '@/lib/labels';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const LEVELS = [
  { id: 'L1', label: 'L1 确认执行', desc: '回复入确认队列，私信确认后发送' },
  { id: 'L2', label: 'L2 自动回复', desc: '评论回复守卫全过后自动发送，私信仍需确认' },
] as const;

export default function ControlBar() {
  const { config, stats, runStatus, progressText, saveConfig, runPipeline, abort, loadConfig, runSelfTest } =
    useMiningStore();
  // pageUrl = webview 实际所在页（did-navigate 回传）；url 是导航目标，重定向后两者不同
  const browserUrl = useEmbedBrowser((s) => s.pageUrl);
  const browserOpen = useEmbedBrowser((s) => s.open);
  const [lastPage, setLastPage] = useState<string | null>(null);

  useEffect(() => {
    void loadConfig();
    // 仅挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = runStatus !== 'idle';
  // 忙碌时保留启动时的页面快照，避免执行现场覆盖浏览器列后 URL 显示丢失
  const pageUrl = browserUrl ?? lastPage;
  const platform = pageUrl ? detectMiningPlatform(pageUrl) : null;
  const canStart = Boolean(pageUrl && platform && !busy);

  const handleStart = () => {
    if (!pageUrl) {
      toast.info('请先在右侧浏览器打开要挖掘的页面');
      return;
    }
    if (!platform) {
      toast.error('暂不支持该平台：请打开抖音 / 小红书 / 快手 / 知乎 / 贴吧的内容页');
      return;
    }
    setLastPage(pageUrl);
    // 手动两步模式：当前页按详情/评论页直采（滚动+截图），不做搜索页下钻
    void runPipeline([{ platform, url: pageUrl, drill: true }]);
  };

  const handleLevel = (level: 'L1' | 'L2') => {
    if (!config) return;
    void saveConfig({ ...config, level });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-400">发送等级：</span>
        {LEVELS.map((l) => (
          <button
            key={l.id}
            title={l.desc}
            disabled={busy || !config}
            onClick={() => handleLevel(l.id)}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all disabled:opacity-50',
              config?.level === l.id
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
            )}
          >
            {l.label}
          </button>
        ))}
        <div className="flex-1" />
        <div className="text-xs text-slate-500">
          本周建联 <span className="font-bold text-emerald-600">{stats?.weeklyContacted ?? 0}</span>
          <span className="mx-2 text-slate-200">|</span>
          近 7 日新增{' '}
          <span className="font-bold text-blue-600">
            {(stats?.last7DaysNew ?? []).reduce((a, b) => a + b, 0)}
          </span>
        </div>
        {busy ? (
          <button
            onClick={() => void abort()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-sm font-medium hover:bg-rose-100"
          >
            <Square size={14} /> 暂停
          </button>
        ) : (
          <button
            onClick={() => void runSelfTest()}
            disabled={!config}
            title="本地模拟搜索页/视频页/验证码，验证 下钻→截图→OCR→验证码恢复 全链路"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white text-slate-600 border border-slate-200 text-sm hover:border-blue-300 disabled:opacity-40"
          >
            <FlaskConical size={14} /> 巡航自检
          </button>
        )}
        <button
          onClick={handleStart}
          disabled={!canStart}
          title={canStart ? '对当前页面做滚动浏览 + 截图采集' : '先在右侧浏览器打开要挖掘的页面'}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          <Play size={14} /> 开始挖掘
        </button>
      </div>

      {/* 当前目标页（两步模式的第 1 步产出） */}
      <div
        className={cn(
          'flex items-center gap-2 text-xs rounded-lg px-3 py-2 border',
          platform && pageUrl
            ? 'bg-emerald-50/60 border-emerald-100 text-emerald-700'
            : 'bg-amber-50/60 border-amber-100 text-amber-700'
        )}
      >
        <Globe size={13} className="shrink-0" />
        {pageUrl ? (
          platform ? (
            <>
              <span className="font-bold shrink-0">
                当前页面：{PUBLIC_PLATFORM_LABELS[platform] ?? platform}
              </span>
              <span className="truncate opacity-80">{pageUrl}</span>
            </>
          ) : (
            <span>当前页面暂不支持挖掘（仅支持抖音 / 小红书 / 快手 / 知乎 / 贴吧内容页），换一个页面试试</span>
          )
        ) : (
          <span>
            {browserOpen
              ? '请先在右侧浏览器输入网址，打开要挖掘的内容页（如视频评论区）'
              : '右侧浏览器列已收起：点子导航右侧「浏览器」按钮展开，再打开目标页面'}
          </span>
        )}
      </div>

      <div
        className={cn(
          'flex items-center gap-2 text-xs',
          busy ? 'text-blue-600' : 'text-slate-400'
        )}
      >
        <Radar size={13} className={busy ? 'animate-pulse' : ''} />
        {progressText}
      </div>
    </div>
  );
}
