/**
 * 半自动发布包（L3）—— 视频号 / 小红书 / 未开通直投渠道的统一投放面板
 *
 * 流程：一键复制分区内容 → 打开平台发布页 → 粘贴发布 → 回填作品链接确认。
 * 操作步骤由渠道 adapter 的 manualEntry.steps 下发（不再写死文案）。
 */
import { useState } from 'react';
import { Check, ClipboardCopy, Download, ExternalLink, Link2, Loader2 } from 'lucide-react';
import type { ScheduleItem } from '@/types';
import { toast } from '@/components/ui/Toast';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { buildPackageSections, exportScriptFile } from './publish-flow';

interface PublishPackageProps {
  item: ScheduleItem;
  /** 平台发布页地址 */
  publishUrl: string;
  /** 渠道名（内置浏览器窗口标题） */
  channelLabel?: string;
  /** 渠道操作步骤（descriptor.manualEntry.steps） */
  steps?: string[];
  onConfirm: (url: string | undefined) => void;
  onCancel: () => void;
}

export default function PublishPackage({
  item,
  publishUrl,
  channelLabel,
  steps,
  onConfirm,
  onCancel,
}: PublishPackageProps) {
  const sections = buildPackageSections(item);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [opening, setOpening] = useState(false);

  const copySection = async (key: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast.error('复制失败，请手动选择复制');
    }
  };

  const openPublishPage = async () => {
    setOpening(true);
    try {
      await bridge.browser.open(publishUrl, channelLabel);
      toast.success('已打开发布页，粘贴内容后点发布');
    } catch (e) {
      toast.error(`打开失败：${(e as Error).message}`);
    } finally {
      setOpening(false);
    }
  };

  const onExport = async () => {
    try {
      const saved = await exportScriptFile(item);
      if (saved) toast.success('脚本已导出');
    } catch (e) {
      toast.error(`导出失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* 分区内容复制 */}
      <div className="space-y-2">
        {sections.map((s) => (
          <div
            key={s.key}
            className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/50"
          >
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-bold text-slate-400 mb-1">{s.label}</p>
              <p className="text-xs text-slate-700 whitespace-pre-wrap line-clamp-4 leading-5">
                {s.content}
              </p>
            </div>
            <button
              onClick={() => void copySection(s.key, s.content)}
              className={cn(
                'shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-bold border transition-all',
                copiedKey === s.key
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                  : 'bg-white border-slate-200 text-slate-500 hover:border-blue-200 hover:text-blue-600'
              )}
            >
              {copiedKey === s.key ? <Check size={12} /> : <ClipboardCopy size={12} />}
              {copiedKey === s.key ? '已复制' : '复制'}
            </button>
          </div>
        ))}
      </div>

      {/* 渠道操作步骤指引（manualEntry.steps） */}
      {steps && steps.length > 0 && (
        <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-100">
          <p className="text-[11px] font-bold text-blue-700 mb-1.5">操作步骤</p>
          <ol className="space-y-1 list-decimal pl-4 text-[11px] text-blue-600/90 leading-4">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      )}

      {/* 操作行 */}
      <div className="flex gap-2">
        <button
          onClick={() => void openPublishPage()}
          disabled={opening}
          className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/20 disabled:opacity-60"
        >
          {opening ? <Loader2 size={14} className="animate-spin" /> : <ExternalLink size={14} />}
          打开平台发布页
        </button>
        <button
          onClick={() => void onExport()}
          className="inline-flex items-center gap-1.5 h-10 px-4 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition-all"
        >
          <Download size={14} />
          导出脚本
        </button>
      </div>

      {/* 回填链接确认 */}
      <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-100">
        <p className="text-[11px] font-bold text-amber-700 mb-2 flex items-center gap-1">
          <Link2 size={11} />
          已在平台发布？粘贴作品链接后确认（链接可留空）
        </p>
        <div className="flex gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://...（可选）"
            className="flex-1 h-9 bg-white border border-amber-200 rounded-lg px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
          />
          <button
            onClick={() => onConfirm(url.trim() || undefined)}
            className="h-9 px-4 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700 transition-colors"
          >
            确认已投放
          </button>
        </div>
      </div>

      <button
        onClick={onCancel}
        className="w-full py-2 text-xs text-slate-400 hover:text-slate-600 transition-colors"
      >
        暂不投放，返回
      </button>
    </div>
  );
}
