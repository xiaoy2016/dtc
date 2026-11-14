import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  ClipboardPaste,
  FileImage,
  Image as ImageIcon,
  Radar,
  Send,
  Trash2,
  Type,
} from 'lucide-react';
import {
  PLATFORM_LABELS,
  type CaptureItem,
  type SourcePlatform,
} from '@/store/capture';
import { cn } from '@/lib/utils';
import {
  CHANNEL_META,
  PLATFORM_OPTIONS,
  STATUS_META,
  type MineFormState,
} from '../shared';
import MineForm from './MineForm';

type InputMode = 'screenshot' | 'text' | 'ai-mine';

interface Props {
  items: CaptureItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  inputMode: InputMode;
  onInputModeChange: (mode: InputMode) => void;
  platform: SourcePlatform;
  onPlatformChange: (p: SourcePlatform) => void;
  textInput: string;
  onTextInputChange: (v: string) => void;
  onTextSubmit: () => void;
  mineForm: MineFormState;
  onMineFormChange: Dispatch<SetStateAction<MineFormState>>;
  onMineSubmit: () => void;
  onImportFiles: (files: File[]) => void;
  busy: boolean;
}

/** 左列：渠道导入（截图/文本/AI 挖掘）+ 内容队列，自 acquisition/index.tsx 机械搬移 */
export default function InputPanel({
  items,
  selectedId,
  onSelect,
  onRemove,
  inputMode,
  onInputModeChange,
  platform,
  onPlatformChange,
  textInput,
  onTextInputChange,
  onTextSubmit,
  mineForm,
  onMineFormChange,
  onMineSubmit,
  onImportFiles,
  busy,
}: Props) {
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="col-span-3 space-y-3">
      {/* 渠道切换 */}
      <div className="flex bg-white rounded-xl p-1 border border-slate-200">
        {(
          [
            { key: 'screenshot', label: '截图', icon: ImageIcon },
            { key: 'text', label: '文本', icon: Type },
            { key: 'ai-mine', label: 'AI 挖掘', icon: Radar },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            onClick={() => onInputModeChange(tab.key)}
            className={cn(
              'flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors',
              inputMode === tab.key
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-500 hover:bg-slate-50'
            )}
          >
            <tab.icon size={14} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* 来源平台选择（截图 / 文本渠道适用，AI 挖掘不需要） */}
      {inputMode !== 'ai-mine' && (
        <div className="rounded-xl border border-slate-200 bg-white p-2">
          <p className="px-1 pb-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            来源平台
          </p>
          <div className="grid grid-cols-3 gap-1">
            {PLATFORM_OPTIONS.map((p) => (
              <button
                key={p.value}
                onClick={() => onPlatformChange(p.value)}
                className={cn(
                  'flex flex-col items-center gap-1 py-1.5 rounded-lg text-[10px] font-medium transition-colors',
                  platform === p.value
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-slate-500 hover:bg-slate-50'
                )}
              >
                <p.icon size={15} />
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 截图渠道：粘贴 / 拖拽 / 点击导入 */}
      {inputMode === 'screenshot' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            onImportFiles(Array.from(e.dataTransfer.files));
          }}
          onClick={() => fileInputRef.current?.click()}
          className={cn(
            'cursor-pointer rounded-xl border-2 border-dashed p-5 text-center transition-colors',
            dragOver
              ? 'border-blue-400 bg-blue-50'
              : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50'
          )}
        >
          <ClipboardPaste size={20} className="mx-auto text-slate-400" />
          <p className="mt-2 text-xs font-medium text-slate-600">粘贴 / 拖拽 / 点击导入</p>
          <p className="mt-1 text-[10px] text-slate-400">
            支持批量 · Cmd+V 粘贴截图
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              onImportFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </div>
      ) : inputMode === 'text' ? (
        /* 文本渠道：直接粘贴评论 / 私信 / 留言 */
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <textarea
            value={textInput}
            onChange={(e) => onTextInputChange(e.target.value)}
            placeholder={
              '粘贴评论区、私信或留言内容…\n支持多条评论 / 多轮私信对话，AI 自动识别意向客户'
            }
            className="w-full h-32 resize-none rounded-lg bg-slate-50 border border-slate-100 p-2.5 text-xs leading-5 text-slate-700 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition-all"
          />
          <button
            onClick={onTextSubmit}
            disabled={!textInput.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Send size={13} />
            添加并分析
          </button>
        </div>
      ) : (
        /* AI 挖掘渠道：填写挖掘条件，AI 直接生成 B 端线索 */
        <MineForm
          form={mineForm}
          setForm={onMineFormChange}
          onSubmit={onMineSubmit}
          busy={busy}
        />
      )}

      <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
        {items.length === 0 && (
          <div className="py-10 text-center text-xs text-slate-400">
            <FileImage size={22} className="mx-auto mb-2 text-slate-300" />
            暂无内容，截个图、粘贴文本或用 AI 挖掘试试
          </div>
        )}
        {items.map((item) => {
          const meta = STATUS_META[item.status];
          const channelIcon = CHANNEL_META[item.channel];
          return (
            <div
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={cn(
                'group cursor-pointer rounded-xl border p-2.5 flex items-center gap-2.5 transition-colors',
                selectedId === item.id
                  ? 'border-blue-300 bg-blue-50/50'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              )}
            >
              <div className="w-11 h-11 rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center shrink-0">
                {item.channel === 'screenshot' && item.imageBase64 ? (
                  <img
                    src={`data:image/jpeg;base64,${item.imageBase64}`}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <channelIcon.icon size={16} className="text-slate-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-700 truncate">{item.title}</p>
                <div className="mt-1 flex items-center gap-1 flex-wrap">
                  <span className={cn('inline-block px-1.5 py-0.5 rounded text-[10px] font-medium', meta.cls)}>
                    {meta.label}
                  </span>
                  <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500">
                    {item.channel === 'ai-mine' ? 'AI 挖掘' : PLATFORM_LABELS[item.platform]}
                  </span>
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(item.id);
                }}
                className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-red-500 transition-all"
                title="删除"
              >
                <Trash2 size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
