/**
 * 功能 2b · 截图证据墙（doc5）：评论线索的截图存证
 * 巡航截图在 AI 分析命中线索后自动挂（source=cruise）；用户也可对当前巡航执行窗手动截图留存。
 * 缩略图点击放大预览；支持删除证据（删记录 + 删文件）。
 */
import { useEffect, useState } from 'react';
import { Camera, Loader2, Trash2, X, ImageOff, FolderSearch } from 'lucide-react';
import { useMiningStore } from '@/store/mining';
import { bridge } from '@/lib/bridge';
import { EVIDENCE_SOURCE_LABELS } from '@/lib/labels';
import type { CommentLeadRecord } from '../../../../electron/shared/contract';

/** 单图：本地路径 → base64 dataURL（绕过 file:// 安全限制） */
function EvidenceImage({ imagePath, alt, className }: { imagePath: string; alt: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void bridge.fs.readImageBase64(imagePath).then((b64) => {
      if (!alive) return;
      if (b64) setSrc(`data:image/jpeg;base64,${b64}`);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [imagePath]);
  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className ?? ''}`}>
        <ImageOff size={14} />
      </div>
    );
  }
  if (!src) return <div className={`animate-pulse bg-slate-100 ${className ?? ''}`} />;
  return <img src={src} alt={alt} className={className} draggable={false} />;
}

export default function EvidenceGallery({ lead }: { lead: CommentLeadRecord }) {
  const { evidenceByLead, loadEvidence, manualCapture, removeEvidence } = useMiningStore();
  const list = evidenceByLead[lead.id];
  const [preview, setPreview] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  // 展开时懒加载证据（list === undefined 表示未加载过；[] 表示已加载且为空）
  useEffect(() => {
    if (list === undefined) void loadEvidence(lead.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, list === undefined]);

  const handleCapture = async () => {
    setCapturing(true);
    await manualCapture(lead.id);
    setCapturing(false);
  };

  const handleOpenFolder = async (imagePath: string) => {
    await bridge.shell.showItemInFolder(imagePath);
  };

  return (
    <div className="rounded-lg border border-emerald-100 bg-emerald-50/40 p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-emerald-700">截图证据</span>
        <span className="text-[10px] text-emerald-600/70">
          {list && list.length > 0 ? `${list.length} 张存证` : '留存截图，回溯线索有据可依'}
        </span>
        <div className="flex-1" />
        <button
          onClick={() => void handleCapture()}
          disabled={capturing}
          title="抓取当前巡航执行窗的画面挂为本条线索证据"
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
        >
          {capturing ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />}
          截图留存
        </button>
      </div>

      {list && list.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {list.map((e) => (
            <div key={e.id} className="relative group">
              <button
                onClick={() => setPreview(e.id)}
                className="block w-24 h-24 rounded-lg overflow-hidden border border-emerald-200 hover:border-emerald-400"
              >
                <EvidenceImage imagePath={e.imagePath} alt={e.ocrText || '证据截图'} className="w-full h-full object-cover" />
              </button>
              <span className="absolute left-1 top-1 text-[9px] px-1 rounded bg-black/50 text-white pointer-events-none">
                {EVIDENCE_SOURCE_LABELS[e.source] ?? e.source}
              </span>
              <button
                onClick={() => {
                  // 删除不可恢复（记录+文件），必须二次确认防误触
                  if (window.confirm('确定删除该证据截图？删除后不可恢复。')) {
                    void removeEvidence(lead.id, e.id);
                  }
                }}
                title="删除该证据"
                className="absolute right-1 top-1 hidden group-hover:flex items-center justify-center w-5 h-5 rounded bg-black/50 text-white hover:bg-rose-500"
              >
                <Trash2 size={11} />
              </button>
              <button
                onClick={() => void handleOpenFolder(e.imagePath)}
                title="在文件夹中显示"
                className="absolute right-1 bottom-1 hidden group-hover:flex items-center justify-center w-5 h-5 rounded bg-black/50 text-white hover:bg-emerald-600"
              >
                <FolderSearch size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 放大预览 */}
      {preview && list && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-8"
          onClick={() => setPreview(null)}
        >
          <div
            className="relative max-w-3xl max-h-full"
            // 阻止冒泡：点击图片本身不应关闭预览（仅遮罩/关闭按钮关闭）
            onClick={(e) => e.stopPropagation()}
          >
            <EvidenceImage
              imagePath={list.find((e) => e.id === preview)?.imagePath ?? ''}
              alt="证据截图"
              className="max-w-full max-h-[80vh] rounded-lg object-contain"
            />
            <button
              onClick={() => setPreview(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white shadow flex items-center justify-center text-slate-600 hover:text-rose-500"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
