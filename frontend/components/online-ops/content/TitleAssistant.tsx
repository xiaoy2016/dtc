/**
 * AI 标题灵感助手（OP-21）—— 原工单中心独立「创作工具」板块收编进创作流程。
 *
 * 在处理工单（创作节点、内容创作弹窗内）时调用：针对当前工单的平台与选题方向
 * 生成标题 / 钩子建议，一键应用到当前工单（视频 = 开头钩子；文章 = 直接替换排期标题，
 * 投放时公众号标题即所选标题，与草稿所见一致）。
 * 不提供「另起排期」入口 —— 选题 → 排期 → 工单的主流程由 AI 规划（AiPlanModal）承担。
 */
import { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import type { ContentPlatform } from '../../../types';
import { useSettingsStore } from '@/store/settings';
import { chatText } from '@/services/llm';
import { extractJson } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/primitives';
import { PLATFORM_LABEL } from '../shared-constants';

interface TitleAssistantProps {
  /** 当前工单的平台（锁定，不另选） */
  platform: ContentPlatform;
  /** 应用建议到当前草稿（视频 = 钩子 / 文章 = 导语） */
  onApply: (title: string) => void;
}

export default function TitleAssistant({ platform, onApply }: TitleAssistantProps) {
  const [direction, setDirection] = useState('');
  const [generating, setGenerating] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  const run = async () => {
    if (!direction.trim() || generating) return;
    setGenerating(true);
    try {
      const isArticle = platform === 'OfficialAccount';
      const system = `你是建材家居门店的${isArticle ? '公众号主编' : '短视频内容策划'}。根据用户给的主题方向，生成5个适合在${PLATFORM_LABEL[platform]}发布的爆款${isArticle ? '文章' : '视频'}标题。
要求：
- 标题有吸引力、贴近装修/瓷砖/家居场景
- ${isArticle ? '适合公众号推文，突出干货/数字/痛点，让人想点进来看' : '带数字或悬念，适合短视频封面，3 秒抓住眼球'}
- 每个标题不超过${isArticle ? 24 : 20}字
输出严格 JSON 数组格式：["标题1","标题2","标题3","标题4","标题5"]
只输出 JSON，不要其他文字。`;
      const raw = await chatText(
        [
          { role: 'system', content: system },
          { role: 'user', content: direction.trim() },
        ],
        { temperature: 0.7 }
      );
      const titles = extractJson<string[]>(raw);
      if (Array.isArray(titles) && titles.length > 0) {
        setResults(titles);
        toast.success(`已生成 ${titles.length} 个标题建议`);
      } else {
        toast.error('AI 返回格式异常');
      }
    } catch (e) {
      toast.error(`AI 生成失败：${(e as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="rounded-xl border border-violet-100 bg-violet-50/40 p-4 space-y-3">
      <p className="text-[11px] font-bold text-violet-700 flex items-center gap-1.5">
        <Sparkles size={12} className="text-violet-500" />
        AI 标题灵感 · {PLATFORM_LABEL[platform]}
        <span className="font-medium text-violet-400">生成建议后一键应用到当前草稿</span>
      </p>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void run()}
          placeholder="内容方向，留空可用默认标题方向…"
          className="flex-1 px-3 py-2 bg-white border border-violet-100 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all"
        />
        <button
          onClick={() => void run()}
          disabled={!direction.trim() || generating || !configured}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all bg-violet-600 text-white hover:bg-violet-700 shadow-sm disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed disabled:shadow-none"
        >
          {generating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          生成建议
        </button>
      </div>

      {!configured && (
        <p className="text-[11px] text-amber-600">需要先在「设置」配置 AI 模型才能使用</p>
      )}

      {generating && (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full rounded-lg" />
          ))}
        </div>
      )}

      {!generating && results.length > 0 && (
        <div className="space-y-1.5">
          {results.map((title, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.04 }}
              className="flex items-center justify-between gap-2 p-2 bg-white border border-violet-100 rounded-lg"
            >
              <p className="text-xs font-medium text-slate-700 truncate">{title}</p>
              <button
                onClick={() => {
                  onApply(title);
                  toast.success('已应用到当前草稿');
                }}
                className="shrink-0 text-[10px] font-bold text-violet-600 hover:text-violet-700 bg-violet-50 px-2 py-1 rounded-md border border-violet-100 hover:bg-violet-100 transition-colors"
              >
                应用
              </button>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
