import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Clapperboard,
  FileImage,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Newspaper,
  NotebookText,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Type,
  Video,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { bridge } from '@/lib/bridge';
import {
  useCaptureStore,
  PLATFORM_LABELS,
  type CaptureItem,
  type ExtractedLead,
  type SourcePlatform,
} from '@/store/capture';
import { useSettingsStore } from '@/store/settings';
import { analyzeContent } from '@/services/capture-analysis';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

/* --------------------------- 渠道 / 平台元数据 --------------------------- */

const PLATFORM_OPTIONS: { value: SourcePlatform; label: string; icon: LucideIcon }[] = [
  { value: 'ShortVideo', label: '抖音/快手', icon: Clapperboard },
  { value: 'RedNote', label: '小红书', icon: NotebookText },
  { value: 'WeChatChannels', label: '视频号', icon: Video },
  { value: 'OfficialAccount', label: '公众号', icon: Newspaper },
  { value: 'PrivateMessage', label: '私信', icon: MessageSquare },
  { value: 'Other', label: '其他', icon: MoreHorizontal },
];

const CHANNEL_META: Record<CaptureItem['channel'], { label: string; icon: LucideIcon }> = {
  screenshot: { label: '截图', icon: ImageIcon },
  text: { label: '文本', icon: Type },
};

/* ------------------------------ 工具 ------------------------------ */

/** 图片压缩：长边 1600px 的 JPEG，返回纯 base64 */
async function compressImage(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}

const STATUS_META: Record<
  CaptureItem['status'],
  { label: string; cls: string }
> = {
  pending: { label: '待识别', cls: 'bg-slate-100 text-slate-500' },
  ocr: { label: 'OCR 识别中', cls: 'bg-blue-50 text-blue-600' },
  'ocr-done': { label: '待分析', cls: 'bg-amber-50 text-amber-600' },
  analyzing: { label: 'AI 分析中', cls: 'bg-blue-50 text-blue-600' },
  analyzed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-600' },
  error: { label: '失败', cls: 'bg-red-50 text-red-600' },
};

const LEVEL_META = {
  High: { label: '高意向', cls: 'bg-rose-50 text-rose-600 border-rose-100' },
  Medium: { label: '中意向', cls: 'bg-amber-50 text-amber-600 border-amber-100' },
  Low: { label: '低意向', cls: 'bg-slate-50 text-slate-500 border-slate-100' },
} as const;

/* --------------------------- 线索结果卡片 --------------------------- */

function LeadCard({
  lead,
  checked,
  onToggle,
}: {
  lead: ExtractedLead;
  checked: boolean;
  onToggle: () => void;
}) {
  const [showReply, setShowReply] = useState(false);
  const level = LEVEL_META[lead.intentLevel];
  const demandTags = [
    lead.demand.style,
    lead.demand.space,
    lead.demand.timeline,
    lead.demand.city,
    lead.demand.budgetRange,
  ].filter(Boolean) as string[];

  return (
    <div
      className={cn(
        'rounded-xl border p-3 transition-colors',
        checked ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200 bg-white hover:border-slate-300',
        lead.saved && 'opacity-70'
      )}
    >
      <div className="flex items-start gap-2">
        {!lead.saved && (
          <input
            type="checkbox"
            checked={checked}
            onChange={onToggle}
            className="mt-1 w-3.5 h-3.5 accent-blue-600"
          />
        )}
        {lead.saved && (
          <CheckCircle2 size={15} className="mt-1 shrink-0 text-emerald-500" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-bold text-slate-900">{lead.authorName}</span>
            <span className={cn('px-1.5 py-0.5 rounded text-[10px] font-bold border', level.cls)}>
              {level.label} {lead.intentScore}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600 leading-5">{lead.rawContent}</p>
          {lead.signals.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {lead.signals.map((s, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-500">
                  {s}
                </span>
              ))}
            </div>
          )}
          {demandTags.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {demandTags.map((d, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-indigo-50 text-[10px] text-indigo-500">
                  {d}
                </span>
              ))}
            </div>
          )}
          {lead.suggestedReply && (
            <button
              onClick={() => setShowReply((v) => !v)}
              className="mt-1.5 text-[11px] text-blue-600 font-medium hover:underline"
            >
              {showReply ? '收起话术' : '查看建议话术'}
            </button>
          )}
          {showReply && lead.suggestedReply && (
            <p className="mt-1 p-2 rounded-lg bg-amber-50 text-[11px] text-amber-900 leading-5">
              {lead.suggestedReply}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ 主页面 ------------------------------ */

export default function Acquisition() {
  const items = useCaptureStore((s) => s.items);
  const pool = useCaptureStore((s) => s.pool);
  const add = useCaptureStore((s) => s.add);
  const update = useCaptureStore((s) => s.update);
  const remove = useCaptureStore((s) => s.remove);
  const setLeads = useCaptureStore((s) => s.setLeads);
  const saveToPool = useCaptureStore((s) => s.saveToPool);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [inputMode, setInputMode] = useState<'screenshot' | 'text'>('screenshot');
  const [platform, setPlatform] = useState<SourcePlatform>('ShortVideo');
  const [textInput, setTextInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const configured = useSettingsStore((s) => Boolean(s.settings.apiKey));
  const selected = items.find((i) => i.id === selectedId) ?? null;

  const totalLeads = items.reduce((n, i) => n + i.leads.length, 0);

  /* ---------- 导入：粘贴 / 拖拽 / 选文件 ---------- */

  const importFiles = useCallback(
    async (files: File[]) => {
      const images = files.filter((f) => f.type.startsWith('image/'));
      if (!images.length) {
        toast.error('未识别到图片文件');
        return;
      }
      let firstId: string | null = null;
      for (const f of images) {
        try {
          const base64 = await compressImage(f);
          const id = add({
            title: f.name || `${PLATFORM_LABELS[platform]}截图 ${new Date().toLocaleString()}`,
            channel: 'screenshot',
            platform,
            imageBase64: base64,
          });
          if (!firstId) firstId = id;
        } catch {
          toast.error(`图片处理失败：${f.name}`);
        }
      }
      if (firstId) {
        setSelectedId(firstId);
        toast.success(`已导入 ${images.length} 张截图`);
      }
    },
    [add, platform]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
        .map((i) => i.getAsFile())
        .filter((f): f is File => Boolean(f));
      if (files.length) {
        e.preventDefault();
        void importFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [importFiles]);

  /* ---------- 内容处理流水线：截图走 OCR，文本直接 AI 分析 ---------- */

  const runPipeline = useCallback(
    async (item: CaptureItem) => {
      // 文本渠道：跳过 OCR，直接分析粘贴内容
      if (item.channel === 'text') {
        const content = item.ocrText?.trim();
        if (!content) {
          update(item.id, { status: 'error', error: '文本内容为空，请重新粘贴' });
          return;
        }
        try {
          update(item.id, { status: 'analyzing', error: undefined });
          const leads = await analyzeContent(content, { channel: 'text', platform: item.platform });
          setLeads(item.id, leads);
          if (leads.length) {
            toast.success(`识别到 ${leads.length} 条潜在客户线索`);
          } else {
            toast.info('AI 未发现有意向的客户内容');
          }
        } catch (e) {
          update(item.id, { status: 'error', error: (e as Error).message });
          toast.error((e as Error).message);
        }
        return;
      }

      // 截图渠道：本地 OCR → AI 分析
      if (!item.imageBase64) {
        update(item.id, { status: 'error', error: '预览图已失效（应用重启后仅保留文本结果），请重新导入截图' });
        return;
      }
      try {
        update(item.id, { status: 'ocr', error: undefined });
        const res = await bridge.ocr.recognize(item.imageBase64);
        const ocrText = res.lines.map((l) => l.text).join('\n');
        update(item.id, {
          status: 'ocr-done',
          ocrText,
          ocrLineCount: res.lines.length,
          imagePath: res.imagePath,
        });

        if (!ocrText.trim()) {
          update(item.id, { status: 'analyzed', leads: [] });
          toast.info('OCR 未识别到文字，可能是截图过糊或无文字');
          return;
        }

        update(item.id, { status: 'analyzing' });
        const leads = await analyzeContent(ocrText, { channel: 'screenshot', platform: item.platform });
        setLeads(item.id, leads);
        if (leads.length) {
          toast.success(`识别到 ${leads.length} 条潜在客户线索`);
        } else {
          toast.info('AI 未发现有意向的客户评论');
        }
      } catch (e) {
        update(item.id, { status: 'error', error: (e as Error).message });
        toast.error((e as Error).message);
      }
    },
    [update, setLeads]
  );

  /* ---------- 文本渠道：粘贴评论 / 私信 / 留言，跳过 OCR 直接分析 ---------- */

  const addTextContent = useCallback(async () => {
    const text = textInput.trim();
    if (!text) {
      toast.error('请先粘贴要分析的文本内容');
      return;
    }
    const firstLine =
      text
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean) ?? '文本线索';
    const id = add({
      title: `${PLATFORM_LABELS[platform]} · ${firstLine.slice(0, 16)}`,
      channel: 'text',
      platform,
      text,
    });
    setTextInput('');
    setSelectedId(id);
    toast.success('已添加文本，开始 AI 分析');
    const item = useCaptureStore.getState().items.find((i) => i.id === id);
    if (item) await runPipeline(item);
  }, [textInput, platform, add, runPipeline]);

  const runAll = useCallback(async () => {
    const todo = items.filter((i) => i.status === 'pending' || i.status === 'error');
    if (!todo.length) {
      toast.info('没有待识别的截图');
      return;
    }
    setBusy(true);
    try {
      for (const item of todo) {
        setSelectedId(item.id);
        await runPipeline(item);
      }
    } finally {
      setBusy(false);
    }
  }, [items, runPipeline]);

  const saveChecked = () => {
    if (!selected || !checkedIds.size) {
      toast.info('请先勾选要保存的线索');
      return;
    }
    const n = saveToPool(selected.id, Array.from(checkedIds));
    if (n > 0) {
      toast.success(`已存入线索池（累计 ${pool.length + n} 条）`);
      setCheckedIds(new Set());
    } else {
      toast.info('勾选的线索均已保存过');
    }
  };

  /* ---------- 渲染 ---------- */

  return (
    <div className="space-y-4">
      {/* 顶部统计 */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Zap size={18} className="fill-blue-600" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">智能获客</h2>
              <p className="text-xs text-slate-400">截图 / 粘贴文本 → AI 提取各渠道客户线索</p>
            </div>
          </div>
          <span className="ml-3 px-2.5 py-1 rounded-lg bg-slate-100 text-xs text-slate-500">
            内容 {items.length} 条
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-xs text-slate-500">
            提取线索 {totalLeads} 条
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-xs text-emerald-600">
            已入池 {pool.length} 条
          </span>
        </div>
        <button
          onClick={runAll}
          disabled={busy}
          className={cn(
            'inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium transition-colors',
            busy
              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-blue-600 text-white hover:bg-blue-700'
          )}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {busy ? '批量处理中…' : '批量识别'}
        </button>
      </div>

      {!configured && (
        <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-100 text-xs text-amber-700">
          尚未配置 AI 模型：OCR 可正常识别文字，但意向分析需要模型支持。请前往「设置」配置
          DeepSeek API Key。
        </div>
      )}

      <div className="grid grid-cols-12 gap-4 items-start">
        {/* 左：渠道导入 + 内容队列 */}
        <div className="col-span-3 space-y-3">
          {/* 渠道切换 */}
          <div className="flex bg-white rounded-xl p-1 border border-slate-200">
            {(
              [
                { key: 'screenshot', label: '截图识别', icon: ImageIcon },
                { key: 'text', label: '粘贴文本', icon: Type },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setInputMode(tab.key)}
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

          {/* 来源平台选择 */}
          <div className="rounded-xl border border-slate-200 bg-white p-2">
            <p className="px-1 pb-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              来源平台
            </p>
            <div className="grid grid-cols-3 gap-1">
              {PLATFORM_OPTIONS.map((p) => (
                <button
                  key={p.value}
                  onClick={() => setPlatform(p.value)}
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
                void importFiles(Array.from(e.dataTransfer.files));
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
                  void importFiles(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </div>
          ) : (
            /* 文本渠道：直接粘贴评论 / 私信 / 留言 */
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <textarea
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={
                  '粘贴评论区、私信或留言内容…\n支持多条评论 / 多轮私信对话，AI 自动识别意向客户'
                }
                className="w-full h-32 resize-none rounded-lg bg-slate-50 border border-slate-100 p-2.5 text-xs leading-5 text-slate-700 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition-all"
              />
              <button
                onClick={() => void addTextContent()}
                disabled={!textInput.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Send size={13} />
                添加并分析
              </button>
            </div>
          )}

          <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {items.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">
                <FileImage size={22} className="mx-auto mb-2 text-slate-300" />
                暂无内容，截个图或粘贴评论文本试试
              </div>
            )}
            {items.map((item) => {
              const meta = STATUS_META[item.status];
              const channelIcon = CHANNEL_META[item.channel];
              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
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
                        {PLATFORM_LABELS[item.platform]}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(item.id);
                      if (selectedId === item.id) setSelectedId(null);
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

        {/* 中：内容预览 + 文本 */}
        <div className="col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden min-h-[300px]">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                {selected && selected.channel === 'text' ? (
                  <Type size={15} className="text-slate-400" />
                ) : (
                  <Camera size={15} className="text-slate-400" />
                )}
                内容详情
                {selected && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-500">
                    {PLATFORM_LABELS[selected.platform]}
                  </span>
                )}
              </h3>
              {selected && (
                <button
                  onClick={() => void runPipeline(selected)}
                  disabled={busy || selected.status === 'ocr' || selected.status === 'analyzing'}
                  className="inline-flex items-center gap-1.5 px-3 h-7 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50"
                >
                  <RefreshCw size={12} />
                  {selected.channel === 'text' ? '重新分析' : '重新识别'}
                </button>
              )}
            </div>

            {!selected ? (
              <div className="py-24 text-center text-xs text-slate-400">
                选择左侧内容查看详情
              </div>
            ) : (
              <div className="p-4 space-y-3 max-h-[600px] overflow-y-auto">
                {selected.channel === 'screenshot' &&
                  (selected.imageBase64 ? (
                    <img
                      src={`data:image/jpeg;base64,${selected.imageBase64}`}
                      alt={selected.title}
                      className="w-full rounded-lg border border-slate-100"
                    />
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-50 text-xs text-slate-400 text-center">
                      预览图已失效（应用重启后不保留），如需重新识别请重新导入
                    </div>
                  ))}

                {selected.error && (
                  <div className="p-3 rounded-lg bg-red-50 text-xs text-red-600 leading-5">
                    {selected.error}
                  </div>
                )}

                {selected.ocrText !== undefined && (
                  <div>
                    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                      {selected.channel === 'text'
                        ? '粘贴文本'
                        : `OCR 识别文本`}（{selected.ocrLineCount ?? 0} 行）
                    </p>
                    <pre className="p-3 rounded-lg bg-slate-50 border border-slate-100 text-[11px] leading-5 text-slate-600 whitespace-pre-wrap max-h-64 overflow-y-auto">
                      {selected.ocrText || '（未识别到文字）'}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 右：AI 提取结果 */}
        <div className="col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden min-h-[300px] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles size={15} className="text-blue-500" />
                AI 提取的线索
              </h3>
              {selected && selected.leads.length > 0 && (
                <button
                  onClick={saveChecked}
                  className="inline-flex items-center gap-1.5 px-3 h-7 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
                >
                  存入线索池
                  {checkedIds.size > 0 && `（${checkedIds.size}）`}
                </button>
              )}
            </div>

            <div className="p-3 space-y-2.5 max-h-[600px] overflow-y-auto">
              {!selected || (selected.status !== 'analyzed' && selected.leads.length === 0) ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  <Sparkles size={22} className="mx-auto mb-2 text-slate-300" />
                  {selected
                    ? selected.status === 'error'
                      ? `分析失败，可点击「${selected.channel === 'text' ? '重新分析' : '重新识别'}」`
                      : '等待识别与分析…'
                    : 'AI 将从截图或文本中提取潜在客户'}
                </div>
              ) : selected.leads.length === 0 ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  未发现有意向的客户内容
                </div>
              ) : (
                selected.leads.map((lead) => (
                  <LeadCard
                    key={lead.id}
                    lead={lead}
                    checked={checkedIds.has(lead.id)}
                    onToggle={() =>
                      setCheckedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(lead.id)) next.delete(lead.id);
                        else next.add(lead.id);
                        return next;
                      })
                    }
                  />
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
