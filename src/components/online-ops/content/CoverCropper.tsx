/**
 * 封面图裁剪器（公众号 2.35:1 固定比例）
 *
 * - 拖拽移动图片位置
 * - 滚轮缩放图片大小
 * - 固定裁剪比例，用户只管选区域
 * - 确认后导出裁剪后的 JPEG Buffer（写到本地临时文件，返回路径）
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Minus, Plus, RotateCw, X } from 'lucide-react';
import { bridge } from '@/lib/bridge';

interface CoverCropperProps {
  /** 原始图片 file path（本地绝对路径） */
  imagePath: string;
  /** 确认裁剪：返回裁剪后的图片本地路径 */
  onConfirm: (croppedPath: string) => void;
  onCancel: () => void;
}

/** 公众号封面比例 2.35:1 */
const ASPECT_W = 235;
const ASPECT_H = 100;

export default function CoverCropper({ imagePath, onConfirm, onCancel }: CoverCropperProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState('');

  // 变换状态：图片在 canvas 上的偏移和缩放
  const offsetRef = useRef({ x: 0, y: 0 });
  const scaleRef = useRef(1);
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // canvas 尺寸
  const canvasW = 560;
  const canvasH = Math.round(canvasW / (ASPECT_W / ASPECT_H));

  // 加载图片（通过主进程读 base64，绕过 file:// 安全限制）
  useEffect(() => {
    if (!imagePath) return;
    let cancelled = false;

    const load = async () => {
      try {
        const base64 = await bridge.fs.readImageBase64(imagePath);
        if (cancelled) return;

        // 根据文件后缀判断 MIME 类型
        const ext = imagePath.split('.').pop()?.toLowerCase() || 'jpg';
        const mimeMap: Record<string, string> = {
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          png: 'image/png',
          gif: 'image/gif',
          bmp: 'image/bmp',
          webp: 'image/webp',
        };
        const mime = mimeMap[ext] || 'image/jpeg';

        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          imgRef.current = img;
          setImgLoaded(true);
          setImgError('');
          // 初始缩放：cover 方式铺满裁剪框
          const cropRatio = ASPECT_W / ASPECT_H;
          const imgRatio = img.width / img.height;
          let scale: number;
          if (imgRatio > cropRatio) {
            scale = canvasH / img.height;
          } else {
            scale = canvasW / img.width;
          }
          scaleRef.current = scale;
          offsetRef.current = {
            x: (canvasW - img.width * scale) / 2,
            y: (canvasH - img.height * scale) / 2,
          };
          draw();
        };
        img.onerror = () => {
          if (!cancelled) setImgError('图片解码失败');
        };
        img.src = `data:${mime};base64,${base64}`;
      } catch (e: any) {
        if (!cancelled) setImgError(e?.message || '图片加载失败');
      }
    };
    load();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagePath]);

  const draw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const img = imgRef.current;
    if (!canvas || !ctx || !img) return;

    ctx.clearRect(0, 0, canvasW, canvasH);

    // 画图片
    const scale = scaleRef.current;
    const { x, y } = offsetRef.current;
    ctx.drawImage(img, x, y, img.width * scale, img.height * scale);

    // 画半透明遮罩（裁剪框外区域变暗）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // 清除裁剪框内的遮罩（露出原图）
    ctx.clearRect(0, 0, canvasW, canvasH);
    // 重绘图片
    ctx.drawImage(img, x, y, img.width * scale, img.height * scale);
    // 再画遮罩，但把裁剪框区域挖掉
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.rect(0, 0, canvasW, canvasH);
    ctx.rect(0, 0, canvasW, canvasH); // 外框（顺时针）
    // 内框（逆时针 = 挖空）——裁剪框就是整个 canvas 大小，因为比例已匹配
    // 等等，canvas 本身就是 2.35:1 了，所以裁剪区域就是整个 canvas
    // 遮罩应该画在裁剪框外，但因为 canvas 大小 = 裁剪框大小，
    // 我们换一种方式：画一个比 canvas 大的视口 + 中间裁剪框
    // 简化：就用整个 canvas 作为裁剪区域，加边框和九宫格线
    ctx.restore();

    // 画裁剪框边框
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, canvasW - 2, canvasH - 2);

    // 画九宫格辅助线
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.lineWidth = 1;
    const thirdW = canvasW / 3;
    const thirdH = canvasH / 3;
    ctx.beginPath();
    ctx.moveTo(thirdW, 0);
    ctx.lineTo(thirdW, canvasH);
    ctx.moveTo(thirdW * 2, 0);
    ctx.lineTo(thirdW * 2, canvasH);
    ctx.moveTo(0, thirdH);
    ctx.lineTo(canvasW, thirdH);
    ctx.moveTo(0, thirdH * 2);
    ctx.lineTo(canvasW, thirdH * 2);
    ctx.stroke();
  };

  // 鼠标按下开始拖拽
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!imgLoaded) return;
    draggingRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offsetRef.current.x,
      origY: offsetRef.current.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - draggingRef.current.startX;
    const dy = e.clientY - draggingRef.current.startY;
    offsetRef.current = {
      x: draggingRef.current.origX + dx,
      y: draggingRef.current.origY + dy,
    };
    draw();
  };

  const handleMouseUp = () => {
    draggingRef.current = null;
  };

  // 滚轮缩放
  const handleWheel = (e: React.WheelEvent) => {
    if (!imgLoaded) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1; // 向下滚缩小，向上滚放大
    const oldScale = scaleRef.current;
    const newScale = Math.max(0.1, Math.min(5, oldScale * delta));
    if (newScale === oldScale) return;

    // 以鼠标位置为中心缩放
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // 缩放前鼠标对应的图片坐标
    const imgX = (mouseX - offsetRef.current.x) / oldScale;
    const imgY = (mouseY - offsetRef.current.y) / oldScale;

    scaleRef.current = newScale;
    // 保持鼠标指向的图片点不动
    offsetRef.current = {
      x: mouseX - imgX * newScale,
      y: mouseY - imgY * newScale,
    };
    draw();
  };

  // 缩放按钮
  const zoomIn = () => {
    if (!imgLoaded) return;
    scaleRef.current = Math.min(5, scaleRef.current * 1.2);
    draw();
  };

  const zoomOut = () => {
    if (!imgLoaded) return;
    scaleRef.current = Math.max(0.1, scaleRef.current / 1.2);
    draw();
  };

  // 重置：重新居中 cover 适配
  const reset = () => {
    const img = imgRef.current;
    if (!img) return;
    const cropRatio = ASPECT_W / ASPECT_H;
    const imgRatio = img.width / img.height;
    let scale: number;
    if (imgRatio > cropRatio) {
      scale = canvasH / img.height;
    } else {
      scale = canvasW / img.width;
    }
    scaleRef.current = scale;
    offsetRef.current = {
      x: (canvasW - img.width * scale) / 2,
      y: (canvasH - img.height * scale) / 2,
    };
    draw();
  };

  // 确认裁剪：导出为 JPEG 存到本地，返回路径
  const handleConfirm = async () => {
    const img = imgRef.current;
    if (!img) return;

    // 输出尺寸：900x383（公众号标准）
    const outW = 900;
    const outH = 383;

    // 计算源图中裁剪区域的坐标
    const scale = scaleRef.current;
    const { x, y } = offsetRef.current;
    const srcX = -x / scale;
    const srcY = -y / scale;
    const srcW = canvasW / scale;
    const srcH = canvasH / scale;

    // 离屏 canvas 导出
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const octx = off.getContext('2d');
    if (!octx) return;

    octx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outW, outH);

    // 转 JPEG base64
    const dataUrl = off.toDataURL('image/jpeg', 0.92);
    const base64 = dataUrl.split(',')[1];

    // 调主进程存盘，返回本地路径
    try {
      const filePath = await bridge.fs.saveCoverImage(base64);
      onConfirm(filePath);
    } catch (e) {
      console.error('保存封面图失败', e);
    }
  };

  return (
    <div className="flex flex-col items-center gap-4">
      <div
        ref={containerRef}
        className="relative rounded-xl overflow-hidden bg-slate-900 select-none"
        style={{ width: canvasW, height: canvasH, cursor: imgLoaded ? 'grab' : 'default' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      >
        <canvas ref={canvasRef} width={canvasW} height={canvasH} className="block" />
        {!imgLoaded && !imgError && (
          <div className="absolute inset-0 flex items-center justify-center text-white/60 text-sm">
            加载中…
          </div>
        )}
        {imgError && (
          <div className="absolute inset-0 flex items-center justify-center text-rose-400 text-sm">
            {imgError}
          </div>
        )}
      </div>

      {/* 工具栏 */}
      <div className="flex items-center gap-2">
        <button
          onClick={zoomOut}
          disabled={!imgLoaded}
          className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          title="缩小"
        >
          <Minus size={16} />
        </button>
        <button
          onClick={zoomIn}
          disabled={!imgLoaded}
          className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          title="放大"
        >
          <Plus size={16} />
        </button>
        <button
          onClick={reset}
          disabled={!imgLoaded}
          className="px-3 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-bold hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5"
        >
          <RotateCw size={14} />
          重置
        </button>
        <span className="text-[11px] text-slate-400 ml-2">
          拖拽移动 · 滚轮缩放 · 固定比例 2.35:1
        </span>
      </div>

      {/* 操作按钮 */}
      <div className="flex gap-3 w-full">
        <button
          onClick={onCancel}
          className="flex-1 h-11 rounded-xl border border-slate-200 bg-white text-slate-600 text-sm font-bold hover:bg-slate-50 inline-flex items-center justify-center gap-2"
        >
          <X size={16} />
          取消
        </button>
        <button
          onClick={handleConfirm}
          disabled={!imgLoaded}
          className="flex-1 h-11 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
        >
          <Check size={16} />
          确认裁剪
        </button>
      </div>
    </div>
  );
}
