/**
 * 内容创作弹窗 —— 内容开发模块的统一入口
 *
 * 根据排期任务的内容形态（公众号=文章 / 抖音·视频号=视频）自动路由到：
 * - ArticleComposer（摘要 + 正文 markdown）
 * - VideoComposer（钩子 + 分镜脚本 + 话题标签 + 拍摄提示）
 *
 * 草稿在弹窗内以结构化状态编辑，保存时序列化为文本存入 ScheduleItem.content，
 * 重新打开时 best-effort 回填，兼容旧的纯文本 content。
 */
import { useEffect, useState } from 'react';
import { Check, Clock, PenLine, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ScheduleItem } from '@/types';
import { PlatformIcon } from '../Common';
import { PLATFORM_LABEL } from '../shared-constants';
import { toast } from '@/components/ui/Toast';
import ArticleComposer from './ArticleComposer';
import VideoComposer from './VideoComposer';
import { getContentKind, CONTENT_KIND_META, type ArticleDraft, type VideoDraft } from './types';
import {
  emptyArticleDraft,
  emptyVideoDraft,
  generateArticleDraft,
  generateVideoDraft,
  parseArticleContent,
  parseVideoContent,
  serializeArticle,
  serializeVideo,
} from './content-generation';

interface ContentComposerModalProps {
  item: ScheduleItem | null;
  onClose: () => void;
  /** 仅保存内容草稿，不改变任务状态 */
  onSaveDraft: (id: string, content: string) => void;
  /** 完成执行：保存内容并标记已发布、记录执行工单 */
  onComplete: (id: string, content: string) => void;
}

export default function ContentComposerModal({
  item,
  onClose,
  onSaveDraft,
  onComplete,
}: ContentComposerModalProps) {
  const [article, setArticle] = useState<ArticleDraft>(emptyArticleDraft());
  const [video, setVideo] = useState<VideoDraft>(emptyVideoDraft());
  const [generating, setGenerating] = useState(false);

  const kind = item ? getContentKind(item) : 'video';
  const meta = CONTENT_KIND_META[kind];

  // 打开任务时回填已有内容
  useEffect(() => {
    if (!item) return;
    if (getContentKind(item) === 'article') {
      setArticle(parseArticleContent(item.content ?? ''));
    } else {
      setVideo(parseVideoContent(item.content ?? ''));
    }
  }, [item]);

  /** 把当前结构化草稿序列化为存储文本 */
  const buildContent = (): string =>
    kind === 'article' ? serializeArticle(article) : serializeVideo(video);

  const runGenerate = async () => {
    if (!item) return;
    setGenerating(true);
    try {
      if (kind === 'article') {
        setArticle(await generateArticleDraft(item.title, item.platform));
      } else {
        setVideo(await generateVideoDraft(item.title, item.platform));
      }
      toast.success('内容已生成，可直接编辑后保存');
    } catch (e) {
      toast.error(`AI 生成失败：${(e as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <AnimatePresence>
      {item && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl shadow-2xl border border-slate-100 overflow-hidden"
            >
              {/* 头部 */}
              <div className="p-6 border-b border-slate-50 flex justify-between items-start bg-slate-50/50 shrink-0">
                <div>
                  <h4 className="font-bold text-slate-900 flex items-center gap-2">
                    <PenLine size={16} className="text-blue-600" />
                    开发{meta.label}内容
                    <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold">
                      {meta.label}
                    </span>
                  </h4>
                  <p className="text-sm font-bold text-slate-700 mt-1">{item.title}</p>
                  <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <PlatformIcon platform={item.platform} />
                      {PLATFORM_LABEL[item.platform]}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock size={11} />
                      {item.date} {item.time || '待定'}
                    </span>
                  </div>
                </div>
                <button
                  onClick={onClose}
                  className="p-2 hover:bg-white rounded-xl text-slate-400 hover:text-slate-600 transition-all"
                >
                  <X size={20} />
                </button>
              </div>

              {/* 创作区（按形态路由） */}
              <div className="p-6 overflow-y-auto">
                {kind === 'article' ? (
                  <ArticleComposer
                    draft={article}
                    onChange={(patch) => setArticle((d) => ({ ...d, ...patch }))}
                    generating={generating}
                    onGenerate={() => void runGenerate()}
                  />
                ) : (
                  <VideoComposer
                    draft={video}
                    onChange={(patch) => setVideo((d) => ({ ...d, ...patch }))}
                    generating={generating}
                    onGenerate={() => void runGenerate()}
                  />
                )}

                <p className="mt-4 text-[10px] text-slate-400 leading-4">
                  内容将关联保存到该排期任务；「完成发布」进入投放流程（API 直投或半自动发布包），
                  投放成功后自动记录执行工单
                </p>
              </div>

              {/* 底部操作 */}
              <div className="p-6 pt-4 bg-slate-50/50 flex gap-3 shrink-0 border-t border-slate-50">
                <button
                  onClick={() => onSaveDraft(item.id, buildContent())}
                  className="flex-1 px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-all"
                >
                  保存草稿
                </button>
                <button
                  onClick={() => onComplete(item.id, buildContent())}
                  className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2"
                >
                  <Check size={16} />
                  完成发布
                </button>
              </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
