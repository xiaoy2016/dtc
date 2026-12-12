/**
 * AI 封面图生成（OP-30）—— 文章投放配图能力
 *
 * 主进程调用文生图服务生成公众号文章封面，经 Electron nativeImage 缩放+压缩到微信规格后落盘，
 * 把本地路径随投放载荷（payload.coverPath）交给渠道发布脚本 / API 直投使用。
 *
 * 微信公众号 thumb 封面图限制（极易踩坑）：
 *   - 尺寸建议：900 × 383（2.35:1）
 *   - 文件大小：6KB ~ 64KB（超出或不足均报 40006 invalid media size）
 *   - 格式：JPG / PNG
 *
 * 兜底策略：AI 生成失败时，本地生成一张渐变+噪点的简约封面，
 * 保证公众号直投不被封面图卡住（公众号图文必须有封面）。
 */
import { app, nativeImage } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { AppError, ERR, type ErrCode } from '../shared/error/errors';

/** 生成结果：code 仅在降级（AI 失败走兜底）或彻底失败时出现，渲染层可编程判断 */
export interface CoverResult {
  ok: boolean;
  message: string;
  code?: ErrCode;
  path?: string;
}

const T2I_BASE = 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image';

/** 公众号封面图推荐尺寸（2.35:1） */
const COVER_W = 900;
const COVER_H = 383;
/** 微信 thumb 素材大小限制：6KB ~ 64KB，留余量卡 60KB 以下 */
const MIN_BYTES = 6 * 1024;
const MAX_BYTES = 60 * 1024;

function buildPrompt(title: string, platformLabel: string): string {
  // platformLabel 参与主体描述（当前仅公众号直投；后续平台接入时按 label 扩展风格）
  const platform = platformLabel || '公众号';
  return `${platform}文章封面图，主题「${title}」：建材家居门店实景，现代简约装修风格，瓷砖与岩板质感细节，暖色灯光，高清摄影质感，画面留出标题排版位置，无文字无水印无logo`;
}

export async function generateCoverImage(
  title: string,
  platformLabel: string
): Promise<CoverResult> {
  const dir = path.join(app.getPath('userData'), 'cover');
  await fsp.mkdir(dir, { recursive: true });

  try {
    // 1. 调 AI 文生图
    const url = `${T2I_BASE}?prompt=${encodeURIComponent(buildPrompt(title, platformLabel))}&image_size=landscape_16_9`;
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new AppError(ERR.COVER_AI_FAILED, `HTTP ${res.status}`);

    const contentType = res.headers.get('content-type') ?? '';
    let buf: Buffer;
    if (contentType.includes('application/json') || contentType.includes('text/')) {
      const json = (await res.json()) as { url?: string; data?: string; image?: string };
      const target = json.data ?? json.image ?? json.url;
      if (!target) throw new AppError(ERR.COVER_AI_FAILED, '模型返回格式异常');
      if (target.startsWith('data:')) {
        buf = Buffer.from(target.split(',')[1] ?? '', 'base64');
      } else {
        const img = await fetch(target, { signal: AbortSignal.timeout(30_000) });
        if (!img.ok) throw new AppError(ERR.COVER_AI_FAILED, `图片下载失败 HTTP ${img.status}`);
        buf = Buffer.from(await img.arrayBuffer());
      }
    } else {
      buf = Buffer.from(await res.arrayBuffer());
    }
    if (buf.length < 1024) throw new AppError(ERR.COVER_AI_FAILED, '图片内容为空');

    // 2. 缩放 + 裁剪 + 压缩到微信规格
    const processed = await processCoverImage(buf);
    const file = path.join(dir, `cover-${Date.now()}.jpg`);
    await fsp.writeFile(file, processed);
    return {
      ok: true,
      message: `封面图已生成（${(processed.length / 1024).toFixed(1)}KB）`,
      path: file,
    };
  } catch (e) {
    // 3. AI 失败 → 兜底：本地生成简约封面（code=COVER_AI_FAILED 标记降级原因）
    try {
      const fallback = await generateFallbackCover(title);
      return {
        ok: true,
        code: ERR.COVER_AI_FAILED,
        message: `AI 生成失败，已使用兜底封面（${e instanceof Error ? e.message : String(e)}）`,
        path: fallback,
      };
    } catch (e2) {
      return {
        ok: false,
        code: ERR.COVER_FALLBACK_FAILED,
        message: `封面图生成失败：${e instanceof Error ? e.message : String(e)}；兜底也失败：${e2 instanceof Error ? e2.message : String(e2)}`,
      };
    }
  }
}

/* ------------------------------ 图片处理（Electron nativeImage） ------------------------------ */

/**
 * 把任意图片处理成 900x383 的 JPEG，文件大小控制在 MIN_BYTES ~ MAX_BYTES 之间。
 * 流程：cover 裁剪 → 二分法找最佳 JPEG 质量 → 极端情况再降分辨率
 */
async function processCoverImage(buf: Buffer): Promise<Buffer> {
  const img = nativeImage.createFromBuffer(buf);
  const { width, height } = img.getSize();
  if (width === 0 || height === 0) throw new AppError(ERR.COVER_INVALID_IMAGE, '图片尺寸无效');

  // cover 裁剪：按短边等比缩放，然后居中裁剪到目标尺寸
  const targetRatio = COVER_W / COVER_H;
  const srcRatio = width / height;
  let scaled: Electron.NativeImage;
  if (srcRatio > targetRatio) {
    // 原图更宽 → 按高度缩放，再裁左右
    scaled = img.resize({ height: COVER_H, quality: 'best' });
    const scaledW = scaled.getSize().width;
    const cropX = Math.floor((scaledW - COVER_W) / 2);
    scaled = scaled.crop({ x: cropX, y: 0, width: COVER_W, height: COVER_H });
  } else {
    // 原图更高 → 按宽度缩放，再裁上下
    scaled = img.resize({ width: COVER_W, quality: 'best' });
    const scaledH = scaled.getSize().height;
    const cropY = Math.floor((scaledH - COVER_H) / 2);
    scaled = scaled.crop({ x: 0, y: cropY, width: COVER_W, height: COVER_H });
  }

  // 二分法找最高 JPEG 质量：质量 30~95，目标 < MAX_BYTES 且 ≥ MIN_BYTES
  let low = 30;
  let high = 95;
  let best: Buffer | null = null;
  while (low <= high) {
    const mid = Math.round((low + high) / 2);
    const out = scaled.toJPEG(mid);
    if (out.length <= MAX_BYTES && out.length >= MIN_BYTES) {
      best = out;
      low = mid + 1; // 试试更高质量
    } else if (out.length > MAX_BYTES) {
      high = mid - 1; // 太大了，降质量
    } else {
      // 太小了，升质量；如果已经是最高质量，就用这个
      best = out;
      low = mid + 1;
    }
  }

  if (!best) {
    // 极端情况：最低质量 + 原尺寸还是太大 → 降分辨率再试
    const smaller = scaled.resize({ width: Math.floor(COVER_W * 0.7), quality: 'best' });
    best = smaller.toJPEG(50);
  }

  // 确保 ≥ MIN_BYTES（概率极低，真遇到了就用兜底图的逻辑补）
  if (best.length < MIN_BYTES) {
    best = padJpegToMinSize(best, MIN_BYTES);
  }

  return best;
}

/* ------------------------------ 兜底封面（纯 Node.js 生成 PNG） ------------------------------ */

/**
 * 生成一张 900x383 的渐变+噪点 PNG 封面作为兜底。
 * 加随机噪点是为了让 PNG 文件大小 > 6KB（纯渐变会被压得很小）。
 */
async function generateFallbackCover(_title: string): Promise<string> {
  const w = COVER_W;
  const h = COVER_H;
  const rowLen = 1 + w * 3; // filter byte + RGB
  const raw = Buffer.alloc(rowLen * h);

  // 渐变配色：深蓝 → 暖灰（建材家居调性）
  const topR = 30, topG = 58, topB = 95;
  const botR = 180, botG = 165, botB = 150;

  // 用确定性伪随机（基于位置），避免每次差异太大
  const seed = 42;
  let rng = seed;
  const rand = () => {
    rng = (rng * 1103515245 + 12345) & 0x7fffffff;
    return rng / 0x7fffffff;
  };

  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    const baseR = Math.round(topR + (botR - topR) * t);
    const baseG = Math.round(topG + (botG - topG) * t);
    const baseB = Math.round(topB + (botB - topB) * t);
    const offset = y * rowLen;
    raw[offset] = 0; // filter: None
    for (let x = 0; x < w; x++) {
      const px = offset + 1 + x * 3;
      // 加 ±8 的随机噪点，让 PNG 不会压太小
      const noise = (rand() - 0.5) * 16;
      raw[px] = clamp255(baseR + noise);
      raw[px + 1] = clamp255(baseG + noise);
      raw[px + 2] = clamp255(baseB + noise);
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const png = buildPng(w, h, compressed);

  // 如果 PNG 还是太小（噪点不够），在 PNG 里加一个 tEXt  chunk 撑大小
  let result = png;
  if (result.length < MIN_BYTES) {
    result = padPngWithText(result, MIN_BYTES);
  }

  const dir = path.join(app.getPath('userData'), 'cover');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `cover-fallback-${Date.now()}.png`);
  await fsp.writeFile(file, result);
  return file;
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/* ------------------------------ PNG 工具 ------------------------------ */

function buildPng(width: number, height: number, idatData: Buffer): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;   // bit depth
  ihdrData[9] = 2;   // color type: RGB
  ihdrData[10] = 0;  // compression
  ihdrData[11] = 0;  // filter
  ihdrData[12] = 0;  // interlace

  const ihdr = pngChunk('IHDR', ihdrData);
  const idat = pngChunk('IDAT', idatData);
  const iend = pngChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdr, idat, iend]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * 给 PNG 加一个 tEXt chunk 来撑文件大小，用于兜底图 <6KB 的极端情况。
 * tEXt 是 PNG 标准文本块，解析器会忽略，不影响显示。
 */
function padPngWithText(png: Buffer, minBytes: number): Buffer {
  const padLen = Math.max(1024, minBytes - png.length + 100);
  // 用随机数据填充（比重复字节更难被压缩，保证文件大小增长）
  const keyword = Buffer.from('Comment\0', 'latin1');
  const textData = crypto.randomBytes(padLen - keyword.length);
  const chunkData = Buffer.concat([keyword, textData]);
  const textChunk = pngChunk('tEXt', chunkData);
  // 插在 IDAT 之前（IHDR 之后），找 IHDR 的结束位置
  // PNG: 8 byte signature + IHDR chunk
  // IHDR: 4 len + 4 type + 13 data + 4 crc = 25 bytes
  const ihdrEnd = 8 + 25;
  return Buffer.concat([png.slice(0, ihdrEnd), textChunk, png.slice(ihdrEnd)]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/* ------------------------------ JPEG 工具 ------------------------------ */

/**
 * 给 JPEG 加一个 COM（注释）段来撑文件大小。
 * 用于极端情况：AI 图压缩后太小（<6KB）。COM 段不影响显示。
 */
function padJpegToMinSize(jpeg: Buffer, minBytes: number): Buffer {
  if (jpeg.length >= minBytes) return jpeg;
  const padLen = minBytes - jpeg.length + 4;
  const comMarker = Buffer.from([0xff, 0xfe]);
  const comLen = Buffer.alloc(2);
  comLen.writeUInt16BE(Math.min(padLen, 65533), 0); // JPEG 段长最大 65535（含2字节长度）
  const comData = crypto.randomBytes(Math.max(0, Math.min(padLen - 2, 65531)));
  const comSegment = Buffer.concat([comMarker, comLen, comData]);
  // 插在 SOI (FF D8) 之后
  return Buffer.concat([jpeg.slice(0, 2), comSegment, jpeg.slice(2)]);
}
