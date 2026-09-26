/**
 * 半自动发布包 —— 全渠道统一投放面板（OP-24：投放全部采用半自动）
 *
 * 流程：打开平台发布页（扫码登录）→ 一键复制分区内容 → 平台内粘贴发布 → 回填作品链接确认。
 * 各渠道操作差异由 adapter 的 manualEntry.steps 下发，本组件只提供统一的投放动作
 * （打开发布页 / 复制 / 导出 / 回填确认），不调用任何 API 直投。
 */
import { useState, useRef } from 'react';
import { Bot, Check, ClipboardCopy, Download, ExternalLink, Link2, Loader2 } from 'lucide-react';
import type { ScheduleItem } from '@/types';
import { toast } from '@/components/ui/Toast';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { buildPublishPayload, buildPackageSections, exportScriptFile } from './publish-flow';
import type { PackageSection } from '@/services/publish/channels';
import type { ChannelAccount } from '../../../../electron/shared/contract';

interface PublishPackageProps {
  item: ScheduleItem;
  /** 平台发布页地址 */
  publishUrl: string;
  /** 渠道名（内置浏览器窗口标题） */
  channelLabel?: string;
  /** 渠道操作步骤（descriptor.manualEntry.steps） */
  steps?: string[];
  /** 承接账号（展示用；扫码登录在内置浏览器中完成） */
  account?: ChannelAccount | null;
  /** 分区内容覆盖（多渠道编排按目标渠道生成时传入；缺省按排期平台构建） */
  sectionsOverride?: PackageSection[];
  /** OP-25：脚本发送（存草稿箱）成功后回调——上层据此推进发布记录到 DraftSaved */
  onSendSuccess?: () => void;
  onConfirm: (url: string | undefined) => void;
  onCancel: () => void;
}

export default function PublishPackage({
  item,
  publishUrl,
  channelLabel,
  steps,
  account,
  sectionsOverride,
  onSendSuccess,
  onConfirm,
  onCancel,
}: PublishPackageProps) {
  const sections = sectionsOverride ?? buildPackageSections(item);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [opening, setOpening] = useState(false);
  /* ---------- OP-24：渠道发布脚本向导（登录 → 仿人工填充 → 发送） ---------- */
  const [scriptBusy, setScriptBusy] = useState(false);
  const [scriptFilled, setScriptFilled] = useState(false);
  const [scriptMsg, setScriptMsg] = useState('');
  const urlInputRef = useRef<HTMLInputElement>(null);

  const runScriptFill = async () => {
    if (!account || scriptBusy) return;
    setScriptBusy(true);
    setScriptMsg('校验登录态（已登录直接复用，未登录弹窗扫码）…');
    try {
      const r = await bridge.channel.browserPublishFill(
        account.id,
        buildPublishPayload(item, account.platform)
      );
      setScriptMsg(r.message);
      setScriptFilled(!!r.readyToSend);
      if (r.ok) toast.success('内容已自动填充，请在浏览器窗口核对');
    } catch (e) {
      setScriptMsg((e as Error).message);
    } finally {
      setScriptBusy(false);
    }
  };

  const runScriptSend = async () => {
    if (!account || !scriptFilled || scriptBusy) return;
    setScriptBusy(true);
    setScriptMsg('触发发送…');
    try {
      const r = await bridge.channel.browserPublishSend(account.id);
      setScriptMsg(r.message);
      if (r.ok) {
        // OP-25：脚本终点 = 存入平台草稿箱，通知上层推进记录到「草稿箱待发布」
        onSendSuccess?.();
        toast.success('已保存到平台草稿箱，请到「投放中心」审批发布');
      }
    } catch (e) {
      setScriptMsg((e as Error).message);
    } finally {
      setScriptBusy(false);
    }
  };

  const copySection = async (key: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast.error('复制失败，请手动选择复制');
    }
  };

  // OP-24：只负责打开平台发布页（内置浏览器扫码登录），绝不触发 API 直投
  const openPublishPage = async () => {
    setOpening(true);
    try {
      await bridge.browser.open(publishUrl, channelLabel);
      toast.success('已打开发布页，扫码登录后按步骤发布');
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

      {/* OP-24：渠道发布脚本向导（指定账号时可用）—— 登录 → 仿人工填充 → 发送 */}
      {account && (
        <div className="p-4 rounded-xl bg-violet-50/50 border border-violet-100 space-y-2.5">
          <p className="text-[11px] font-bold text-violet-700 flex items-center gap-1.5">
            <Bot size={12} />
            渠道发布脚本 · {account.name}
            <span className="font-medium text-violet-400">登录 → 自动填充 → 发送</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void runScriptFill()}
              disabled={scriptBusy}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 transition-all disabled:opacity-50"
            >
              {scriptBusy ? <Loader2 size={12} className="animate-spin" /> : <Bot size={12} />}
              ① 登录并自动填充
            </button>
            <button
              onClick={() => void runScriptSend()}
              disabled={!scriptFilled || scriptBusy}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ② 发送
            </button>
          </div>
          <p className="text-[10px] text-violet-500/80 leading-4">
            已登录 → 直接复用登录态；未登录 → 弹窗扫码。发送后平台的最后安全确认（扫码 / 验证）请在窗口内人工完成，
            完成后回填作品链接。脚本训练中的渠道会提示改用下方手动发布。
          </p>
          {scriptMsg && (
            <p className="text-[10px] text-slate-500 bg-white/70 rounded-lg px-2.5 py-1.5 leading-4 break-all">
              {scriptMsg}
            </p>
          )}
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
          打开平台发布页（扫码登录）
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
            ref={urlInputRef}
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
