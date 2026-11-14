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
import { Check, ChevronDown, Clock, PenLine, Sparkles, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ScheduleItem } from '@/types';
import { PlatformIcon } from '../Common';
import { PLATFORM_LABEL } from '../shared-constants';
import { toast } from '@/components/ui/Toast';
import ConfirmDialog from '../parts/ConfirmDialog';
import TitleAssistant from './TitleAssistant';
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
  /** 应用 AI 标题到文章时同步改排期标题（保证投放时的标题与所见一致） */
  onRename?: (id: string, title: string) => void;
}

export default function ContentComposerModal({
  item,
  onClose,
  onSaveDraft,
  onComplete,
  onRename,
}: ContentComposerModalProps) {
  const [article, setArticle] = useState<ArticleDraft>(emptyArticleDraft());
  const [video, setVideo] = useState<VideoDraft>(emptyVideoDraft());
  const [generating, setGenerating] = useState(false);
  /** 打开时序列化后的初始内容基线，用于判定「用户已编辑未保存」 */
  const [baseline, setBaseline] = useState('');
  /** 二次确认类型：AI 覆盖草稿 / 关闭未保存弹窗 */
  const [confirmAction, setConfirmAction] = useState<'overwrite' | 'close' | null>(null);
  /** OP-21：AI 标题灵感面板展开态 */
  const [assistantOpen, setAssistantOpen] = useState(false);

  const kind = item ? getContentKind(item) : 'video';
  const meta = CONTENT_KIND_META[kind];

  // 打开任务时回填已有内容，并记录基线（序列化一次，避免与原始文本格式差异误判 dirty）
  useEffect(() => {
    if (!item) return;
    if (getContentKind(item) === 'article') {
      const draft = parseArticleContent(item.content ?? '');
      setArticle(draft);
      setBaseline(serializeArticle(draft));
    } else {
      const draft = parseVideoContent(item.content ?? '');
      setVideo(draft);
      setBaseline(serializeVideo(draft));
    }
  }, [item]);

  /** 把当前结构化草稿序列化为存储文本 */
  const buildContent = (): string =>
    kind === 'article' ? serializeArticle(article) : serializeVideo(video);

  /** OP-07：用户已编辑但尚未保存 */
  const dirty = item != null && buildContent() !== baseline;

  const doGenerate = async () => {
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

  /** OP-04：已有编辑内容时，AI 生成前先二次确认，不静默覆盖用户草稿 */
  const runGenerate = async () => {
    if (!item || generating) return;
    if (dirty) {
      setConfirmAction('overwrite');
      return;
    }
    await doGenerate();
  };

  /** OP-07：关闭前拦截——生成中或存在未保存编辑时先确认 */
  const requestClose = () => {
    if (generating || dirty) {
      setConfirmAction('close');
      return;
    }
    onClose();
  };

  return (
    <AnimatePresence>
      {item && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={requestClose}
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
                  onClick={requestClose}
                  className="p-2 hover:bg-white rounded-xl text-slate-400 hover:text-slate-600 transition-all"
                >
                  <X size={20} />
                </button>
              </div>

              {/* 创作区（按形态路由） */}
              <div className="p-6 overflow-y-auto">
                {/* OP-21：AI 标题灵感收编进创作流程（处理工单时调用），折叠默认收起 */}
                <div className="mb-4">
                  <button
                    onClick={() => setAssistantOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-200 bg-violet-50/60 text-[11px] font-bold text-violet-600 hover:bg-violet-100 transition-all"
                  >
                    <Sparkles size={12} />
                    AI 标题灵感
                    <ChevronDown size={12} className={`transition-transform ${assistantOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {assistantOpen && (
                    <div className="mt-2">
                      <TitleAssistant
                        platform={item.platform}
                        onApply={(title) => {
                          if (kind === 'article') {
                            // 文章：AI 标题同步为排期标题，保证投放进公众号的标题与用户所选一致
                            onRename?.(item.id, title);
                          } else {
                            setVideo((d) => ({ ...d, hook: title }));
                          }
                        }}
                      />
                    </div>
                  )}
                </div>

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
                  内容将关联保存到该排期任务；「完成创作」后进入投放流程（API 直投或半自动发布包），
                  投放成功后关联工单自动闭环
                </p>
              </div>

              {/* 底部操作（OP-07：生成中禁用，避免把半成品带入投放流程） */}
              <div className="p-6 pt-4 bg-slate-50/50 flex gap-3 shrink-0 border-t border-slate-50">
                <button
                  onClick={() => onSaveDraft(item.id, buildContent())}
                  disabled={generating}
                  className="flex-1 px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  保存草稿
                </button>
                <button
                  onClick={() => onComplete(item.id, buildContent())}
                  disabled={generating}
                  className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
                >
                  <Check size={16} />
                  完成创作 · 去投放
                </button>
              </div>
            </motion.div>
          </motion.div>

          {/* OP-04 / OP-07：AI 覆盖草稿 / 关闭未保存内容的二次确认 */}
          <ConfirmDialog
            open={confirmAction === 'overwrite'}
            title="用 AI 生成结果覆盖当前内容？"
            message="当前弹窗内已有编辑中的内容，AI 生成后将整体替换，且替换后不可恢复。建议先「保存草稿」再生成。"
            confirmText="覆盖生成"
            onConfirm={() => {
              setConfirmAction(null);
              void doGenerate();
            }}
            onCancel={() => setConfirmAction(null)}
          />
          <ConfirmDialog
            open={confirmAction === 'close'}
            title={generating ? 'AI 正在生成中' : '放弃未保存的编辑？'}
            message={
              generating
                ? '生成期间关闭弹窗将丢失本次生成与编辑内容。'
                : '当前内容尚未保存，关闭后将丢失本次编辑。'
            }
            confirmText={generating ? '仍要关闭' : '放弃并关闭'}
            tone="danger"
            onConfirm={() => {
              setConfirmAction(null);
              onClose();
            }}
            onCancel={() => setConfirmAction(null)}
          />
        </>
      )}
    </AnimatePresence>
  );
}
