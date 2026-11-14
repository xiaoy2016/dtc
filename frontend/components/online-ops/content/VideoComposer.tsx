/**
 * 视频脚本创作器（抖音 / 视频号短视频）—— 纯受控视图
 * 结构：开头钩子 + 分镜脚本(画面/口播/时长) + 话题标签 + 拍摄提示。
 * AI 生成与保存由父组件（ContentComposerModal）负责。
 */
import { Clapperboard, Hash, Loader2, Plus, Sparkles, Trash2, Video, Zap } from 'lucide-react';
import { useSettingsStore } from '@/store/settings';
import { newShot } from './content-generation';
import type { VideoDraft, VideoShot } from './types';

interface VideoComposerProps {
  draft: VideoDraft;
  onChange: (patch: Partial<VideoDraft>) => void;
  generating: boolean;
  onGenerate: () => void;
}

const inputCls =
  'w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-[13px] leading-5 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 transition-all resize-none';

export default function VideoComposer({
  draft,
  onChange,
  generating,
  onGenerate,
}: VideoComposerProps) {
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  const updateShot = (id: string, patch: Partial<VideoShot>) =>
    onChange({
      shots: draft.shots.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });
  const addShot = () => onChange({ shots: [...draft.shots, newShot()] });
  const removeShot = (id: string) =>
    onChange({ shots: draft.shots.length > 1 ? draft.shots.filter((s) => s.id !== id) : draft.shots });

  const totalSeconds = draft.shots.reduce((n, s) => {
    const m = s.duration.match(/(\d+)/);
    return n + (m ? Number(m[1]) : 0);
  }, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
          <Video size={13} className="text-violet-600" />
          短视频脚本
          {totalSeconds > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 normal-case tracking-normal">
              约 {totalSeconds}s
            </span>
          )}
        </label>
        <button
          onClick={onGenerate}
          disabled={generating || !configured}
          className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-bold transition-colors ${
            generating || !configured
              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-violet-600 text-white hover:bg-violet-700'
          }`}
        >
          {generating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {draft.hook || draft.shots.some((s) => s.visual || s.voiceover) ? '重新生成脚本' : 'AI 写脚本'}
        </button>
      </div>

      {!configured && (
        <p className="text-xs text-amber-600">
          需要先在「设置」配置 AI 模型才能使用 AI 生成，也可直接手动编写
        </p>
      )}

      {/* 开头钩子 */}
      <div>
        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
          <Zap size={12} className="text-amber-500" />
          开头 3 秒钩子
        </label>
        <input
          type="text"
          value={draft.hook}
          onChange={(e) => onChange({ hook: e.target.value })}
          placeholder="一句话制造悬念/痛点/反差，让人停下来…"
          className={inputCls}
        />
      </div>

      {/* 分镜脚本 */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
            <Clapperboard size={12} />
            分镜脚本（{draft.shots.length} 镜）
          </label>
          <button
            onClick={addShot}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-600 hover:text-violet-700"
          >
            <Plus size={12} />
            添加分镜
          </button>
        </div>

        <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
          {draft.shots.map((shot, i) => (
            <div
              key={shot.id}
              className="rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 space-y-2"
            >
              <div className="flex items-center gap-2">
                <span className="shrink-0 w-5 h-5 rounded-md bg-violet-100 text-violet-600 text-[10px] font-bold flex items-center justify-center">
                  {i + 1}
                </span>
                <input
                  type="text"
                  value={shot.duration}
                  onChange={(e) => updateShot(shot.id, { duration: e.target.value })}
                  placeholder="时长 3s"
                  className="w-20 px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] focus:outline-none focus:border-violet-400"
                />
                <button
                  onClick={() => removeShot(shot.id)}
                  className="ml-auto p-1 text-slate-300 hover:text-red-500 transition-colors"
                  title="删除该分镜"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <input
                type="text"
                value={shot.visual}
                onChange={(e) => updateShot(shot.id, { visual: e.target.value })}
                placeholder="画面/镜头：人物动作、场景、道具、字幕重点…"
                className={inputCls}
              />
              <textarea
                value={shot.voiceover}
                onChange={(e) => updateShot(shot.id, { voiceover: e.target.value })}
                placeholder="口播文案（口语化短句）…"
                rows={2}
                className={inputCls}
              />
            </div>
          ))}
        </div>
      </div>

      {/* 话题标签 */}
      <div>
        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
          <Hash size={12} />
          话题标签
        </label>
        <input
          type="text"
          value={draft.tags}
          onChange={(e) => onChange({ tags: e.target.value })}
          placeholder="#瓷砖选购 #装修避坑 #本地门店"
          className={inputCls}
        />
      </div>

      {/* 拍摄提示 */}
      <div>
        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
          <Clapperboard size={12} />
          拍摄 / 剪辑提示
        </label>
        <textarea
          value={draft.tips}
          onChange={(e) => onChange({ tips: e.target.value })}
          placeholder="机位、节奏、BGM 风格、字幕样式…"
          rows={2}
          className={inputCls}
        />
      </div>
    </div>
  );
}
