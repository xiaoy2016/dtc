/**
 * 线索卡片共享件（LeadCard / RunTimeline 复用，消除双份实现）
 *
 * 拆出来源：两处各自维护了一份完全相同的 阶段步进器 / 评分色阶 / 私信面板 / 建联表单
 * （约 150 行重复 JSX + 逻辑）。改文案或交互只需改这里。
 */
import { Check, Copy, PhoneCall } from 'lucide-react';
import { COMMENT_STAGE_META } from '@/lib/labels';
import { cn } from '@/lib/utils';
import type { CommentLeadStage } from '../../../../electron/shared/contract';

export const STAGE_FLOW: CommentLeadStage[] = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported'];

/** 阶段步进器：Discarded 显示「已弃用」，其余按 STAGE_FLOW 点亮进度 */
export function StageStepper({ stage }: { stage: CommentLeadStage }) {
  const idx = STAGE_FLOW.indexOf(stage);
  if (stage === 'Discarded') {
    return <span className="text-[10px] text-slate-400">已弃用</span>;
  }
  return (
    <div className="flex items-center gap-1">
      {STAGE_FLOW.map((s, i) => (
        <span
          key={s}
          title={COMMENT_STAGE_META[s]?.label ?? s}
          className={cn(
            'h-1.5 w-6 rounded-full',
            i <= idx ? 'bg-blue-500' : 'bg-slate-200',
            i === idx && 'bg-blue-600'
          )}
        />
      ))}
    </div>
  );
}

/** 评分徽标色阶：≥75 高意向（红）/ ≥55 中意向（黄）/ 其余低（灰） */
export function scoreBadgeCls(score: number): string {
  return score >= 75
    ? 'bg-rose-50 text-rose-600 border-rose-100'
    : score >= 55
      ? 'bg-amber-50 text-amber-600 border-amber-100'
      : 'bg-slate-50 text-slate-500 border-slate-100';
}

/** 复制文本到剪贴板；成功与否由调用方 toast（文案场景不同） */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 私信话术面板：编辑 + 复制 + 收起（两处卡片同款交互） */
export function DmPanel({
  value,
  onChange,
  onCopy,
  onClose,
  copied,
}: {
  value: string;
  onChange: (v: string) => void;
  onCopy: () => void;
  onClose: () => void;
  copied: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 bg-blue-50/50 border border-blue-100 rounded-lg p-3">
      <div className="text-xs text-blue-700 font-medium">
        私信话术（复制后到平台私信，发完点「标记已私信」）
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        className="text-xs p-2 rounded border border-blue-200 focus:outline-none focus:border-blue-400 resize-none"
      />
      <div className="flex gap-2">
        <button
          onClick={onCopy}
          className="flex items-center gap-1 px-3 py-1 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />} 复制话术
        </button>
        <button
          onClick={onClose}
          className="px-3 py-1 rounded border border-slate-200 text-slate-500 text-xs"
        >
          收起
        </button>
      </div>
    </div>
  );
}

/** 建联登记表单：联系方式摘要 + 标记/取消 */
export function ContactForm({
  value,
  onChange,
  onSubmit,
  onCancel,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-2 bg-emerald-50/50 border border-emerald-100 rounded-lg p-3">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="联系方式摘要（电话 / 微信号）"
        className="flex-1 text-xs p-2 rounded border border-emerald-200 focus:outline-none focus:border-emerald-400"
      />
      <button
        onClick={onSubmit}
        className="flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
      >
        <PhoneCall size={12} /> 标记建联
      </button>
      <button
        onClick={onCancel}
        className="px-3 py-1 rounded border border-slate-200 text-slate-500 text-xs"
      >
        取消
      </button>
    </div>
  );
}
