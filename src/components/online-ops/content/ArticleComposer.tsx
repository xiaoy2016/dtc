/**
 * 文章创作器（公众号长图文）—— 纯受控视图
 * 结构：内容摘要 + 正文(markdown)；AI 生成与保存由父组件（ContentComposerModal）负责。
 */
import { AlignLeft, FileText, Loader2, Sparkles } from 'lucide-react';
import { useSettingsStore } from '@/store/settings';
import { wordCount } from '@/lib/utils';
import type { ArticleDraft } from './types';

interface ArticleComposerProps {
  draft: ArticleDraft;
  onChange: (patch: Partial<ArticleDraft>) => void;
  generating: boolean;
  onGenerate: () => void;
}

export default function ArticleComposer({
  draft,
  onChange,
  generating,
  onGenerate,
}: ArticleComposerProps) {
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));
  const bodyWords = wordCount(draft.body);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
          <FileText size={13} className="text-emerald-600" />
          公众号文章
        </label>
        <button
          onClick={onGenerate}
          disabled={generating || !configured}
          className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-bold transition-colors ${
            generating || !configured
              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-emerald-600 text-white hover:bg-emerald-700'
          }`}
        >
          {generating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {draft.body ? '重新生成全文' : 'AI 写文章'}
        </button>
      </div>

      {!configured && (
        <p className="text-xs text-amber-600">
          需要先在「设置」配置 AI 模型才能使用 AI 生成，也可直接手动编写
        </p>
      )}

      {/* 摘要 */}
      <div>
        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
          <AlignLeft size={12} />
          内容摘要 / 导语
        </label>
        <input
          type="text"
          value={draft.summary}
          onChange={(e) => onChange({ summary: e.target.value })}
          placeholder="一句话摘要，显示在公众号摘要位（AI 会自动生成）"
          maxLength={60}
          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all"
        />
      </div>

      {/* 正文 */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            正文（支持 Markdown 小节标题）
          </label>
          <span className="text-[10px] text-slate-400">约 {bodyWords} 字 · 建议阅读 {Math.max(1, Math.round(bodyWords / 350))} 分钟</span>
        </div>
        <textarea
          value={draft.body}
          onChange={(e) => onChange({ body: e.target.value })}
          placeholder={'AI 生成或手动编写正文，例如：\n## 一、为什么阳台瓷砖要选防滑款\n……\n## 二、三种高性价比搭配\n……'}
          rows={14}
          className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm leading-7 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all resize-none font-mono"
        />
      </div>
    </div>
  );
}
