import React from 'react';
import { Camera, RefreshCw } from 'lucide-react';
import { PLATFORM_LABELS, type CaptureItem } from '@/store/capture';
import { CHANNEL_META } from '../shared';
import { cn } from '@/lib/utils';

interface Props {
  item: CaptureItem | null;
  busy: boolean;
  onRerun: (item: CaptureItem) => void;
}

export default function DetailPanel({ item, busy, onRerun }: Props) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden min-h-[300px]">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          {item ? (
            (() => {
              const DetailIcon = CHANNEL_META[item.channel].icon;
              return <DetailIcon size={15} className="text-slate-400" />;
            })()
          ) : (
            <Camera size={15} className="text-slate-400" />
          )}
          内容详情
          {item && item.channel !== 'ai-mine' && (
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-500">
              {PLATFORM_LABELS[item.platform]}
            </span>
          )}
          {item && item.channel === 'ai-mine' && (
            <span className="px-1.5 py-0.5 rounded bg-violet-50 text-[10px] font-medium text-violet-600">
              AI 挖掘
            </span>
          )}
        </h3>
        {item && (
          <button
            onClick={() => onRerun(item)}
            disabled={busy || item.status === 'ocr' || item.status === 'analyzing'}
            className="inline-flex items-center gap-1.5 px-3 h-7 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} />
            {item.channel === 'text'
              ? '重新分析'
              : item.channel === 'ai-mine'
                ? '重新挖掘'
                : '重新识别'}
          </button>
        )}
      </div>

      {!item ? (
        <div className="py-24 text-center text-xs text-slate-400">
          选择左侧内容查看详情
        </div>
      ) : (
        <div className="p-4 space-y-3 max-h-[600px] overflow-y-auto">
          {item.channel === 'screenshot' &&
            (item.imageBase64 ? (
              <img
                src={`data:image/jpeg;base64,${item.imageBase64}`}
                alt={item.title}
                className="w-full rounded-lg border border-slate-100"
              />
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 text-xs text-slate-400 text-center">
                预览图已失效（应用重启后不保留），如需重新识别请重新导入
              </div>
            ))}

          {item.error && (
            <div className="p-3 rounded-lg bg-red-50 text-xs text-red-600 leading-5">
              {item.error}
            </div>
          )}

          {/* AI 挖掘渠道：展示挖掘条件 */}
          {item.channel === 'ai-mine' && (() => {
            let params: { industry?: string; region?: string; keywords?: string; customerType?: string; quantity?: number } | null = null;
            try {
              params = item.ocrText ? JSON.parse(item.ocrText) : null;
            } catch {
              params = null;
            }
            if (!params) {
              return (
                <div className="p-3 rounded-lg bg-slate-50 text-xs text-slate-400 text-center">
                  挖掘参数已失效，请重新填写
                </div>
              );
            }
            const rows: { label: string; value: string }[] = [
              { label: '目标行业', value: params.industry || '—' },
              { label: '目标地区', value: params.region || '—' },
              { label: '关键词/产品', value: params.keywords || '—' },
              { label: '客户类型', value: params.customerType || '—' },
              { label: '挖掘数量', value: `${params.quantity ?? 10} 条` },
            ];
            return (
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  挖掘条件
                </p>
                <div className="rounded-lg bg-slate-50 border border-slate-100 p-3 space-y-1.5">
                  {rows.map((r) => (
                    <div key={r.label} className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">{r.label}</span>
                      <span className="text-slate-700 font-medium">{r.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* 截图 / 文本渠道：展示 OCR 文本 / 粘贴文本 */}
          {item.channel !== 'ai-mine' && item.ocrText !== undefined && (
            <div>
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                {item.channel === 'text'
                  ? '粘贴文本'
                  : `OCR 识别文本`}（{item.ocrLineCount ?? 0} 行）
              </p>
              <pre className="p-3 rounded-lg bg-slate-50 border border-slate-100 text-[11px] leading-5 text-slate-600 whitespace-pre-wrap max-h-64 overflow-y-auto">
                {item.ocrText || '（未识别到文字）'}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
