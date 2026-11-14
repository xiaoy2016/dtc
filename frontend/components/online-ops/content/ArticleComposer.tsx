/**
 * 文章创作器（公众号长图文）—— 纯受控视图
 * 结构：封面图（可裁剪） + 内容摘要 + 正文(markdown)；AI 生成与保存由父组件负责。
 */
import { useState, useEffect } from 'react';
import { AlignLeft, FileText, ImageIcon, Loader2, Sparkles, Upload } from 'lucide-react';
import { useSettingsStore } from '@/store/settings';
import { wordCount } from '@/lib/utils';
import { bridge } from '@/lib/bridge';
import { motion, AnimatePresence } from 'motion/react';
import type { ArticleDraft } from './types';
import CoverCropper from './CoverCropper';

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
  const [cropperOpen, setCropperOpen] = useState(false);
  const [rawImagePath, setRawImagePath] = useState('');
  const [coverPreview, setCoverPreview] = useState('');

  // coverPath 变化时加载预览图（base64 方式，绕过 file:// 限制）
  useEffect(() => {
    if (!draft.coverPath) {
      setCoverPreview('');
      return;
    }
    let cancelled = false;
    bridge.fs.readImageBase64(draft.coverPath).then((b64) => {
      if (!cancelled && b64) {
        setCoverPreview(`data:image/jpeg;base64,${b64}`);
      }
    }).catch(() => {
      if (!cancelled) setCoverPreview('');
    });
    return () => { cancelled = true; };
  }, [draft.coverPath]);

  // 选择图片 → 打开裁剪器
  const handleSelectImage = async () => {
    const files = await bridge.dialog.openFile({
      title: '选择封面图',
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'] }],
      properties: ['openFile'],
    });
    if (files?.[0]) {
      setRawImagePath(files[0]);
      setCropperOpen(true);
    }
  };

  // 裁剪确认 → 保存为封面
  const handleCropConfirm = (croppedPath: string) => {
    onChange({ coverPath: croppedPath });
    setCropperOpen(false);
    setRawImagePath('');
  };

  const handleCropCancel = () => {
    setCropperOpen(false);
    setRawImagePath('');
  };

  const handleRemoveCover = () => {
    onChange({ coverPath: '' });
  };

  // 重新裁剪已有封面
  const handleRecrop = () => {
    if (draft.coverPath) {
      setRawImagePath(draft.coverPath);
      setCropperOpen(true);
    }
  };

  // 文件名提取
  const fileName = draft.coverPath ? draft.coverPath.split(/[/\\]/).pop() ?? '' : '';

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

      {/* 封面图 */}
      <div>
        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
          <ImageIcon size={12} />
          封面图
          <span className="text-rose-500 font-normal normal-case tracking-normal">* 必须</span>
        </label>
        {draft.coverPath ? (
          <div className="relative group rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            {coverPreview && (
              <img
                src={coverPreview}
                alt="封面预览"
                className="w-full h-40 object-cover"
              />
            )}
            <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/50 transition-all flex items-center justify-center opacity-0 group-hover:opacity-100">
              <div className="flex gap-2">
                <button
                  onClick={handleRecrop}
                  className="px-3 h-8 bg-white text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-100"
                >
                  重新裁剪
                </button>
                <button
                  onClick={handleSelectImage}
                  className="px-3 h-8 bg-emerald-500 text-white rounded-lg text-xs font-bold hover:bg-emerald-600"
                >
                  更换
                </button>
                <button
                  onClick={handleRemoveCover}
                  className="px-3 h-8 bg-rose-500 text-white rounded-lg text-xs font-bold hover:bg-rose-600"
                >
                  移除
                </button>
              </div>
            </div>
            <p className="px-3 py-2 text-[10px] text-slate-500 bg-white truncate border-t border-slate-100">
              {fileName} · 900 × 383
            </p>
          </div>
        ) : (
          <button
            onClick={handleSelectImage}
            className="w-full h-32 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/50 flex flex-col items-center justify-center gap-2 text-slate-400 hover:border-emerald-400 hover:bg-emerald-50/30 hover:text-emerald-600 transition-all"
          >
            <Upload size={20} />
            <span className="text-xs font-bold">点击选择封面图</span>
            <span className="text-[10px] text-slate-400">
              选择后可自由裁剪，输出 900 × 383（公众号标准）
            </span>
          </button>
        )}
      </div>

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
          rows={12}
          className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm leading-7 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all resize-none font-mono"
        />
      </div>

      {/* 裁剪器弹窗 */}
      <AnimatePresence>
        {cropperOpen && rawImagePath && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6"
            onClick={handleCropCancel}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-6 shadow-2xl"
            >
              <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
                <ImageIcon size={16} className="text-emerald-600" />
                裁剪封面图
              </h3>
              <CoverCropper
                imagePath={rawImagePath}
                onConfirm={handleCropConfirm}
                onCancel={handleCropCancel}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
