/**
 * 截图队列（v0.4.4 OCR 盯盘主通道——从 cruise.ts 拆出的独立模块）
 *
 * 职责：对前台可见的执行窗截图（长边压缩 JPEG）→ 入队（超限丢弃最旧）→
 * 渲染层 pullShots 拉走做本地 OCR + AI 分析。主进程不做内容解析（架构铁律：不做爬虫）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MiningShot } from '../../shared/contract';
import type { BrowserContainer } from '../publish/browser/container';
import { DEBUG, getDebugDir } from './debug';
import { setStatus } from './run-state';

const MAX_SHOT_QUEUE = 80;
const shotQueue: MiningShot[] = [];
let shotSeq = 0;
let shotsDropped = 0;

/** 对执行窗截图（压缩 JPEG base64，长边 ≤1280；窗口须前台可见） */
export async function captureShot(
  container: BrowserContainer,
  platform: string,
  url: string
): Promise<MiningShot | null> {
  try {
    if (container.win.isDestroyed()) return null;
    const image = await container.win.webContents.capturePage();
    // 长边压缩到 1280，JPEG 质量 70——OCR 足够清晰且控制传输体积
    // 修复：竖屏页面高度超限时也要压缩（此前只压宽度，长截图 base64 巨大拖慢 OCR 传输）
    const { width, height } = image.getSize();
    const resized =
      Math.max(width, height) > 1280
        ? width >= height
          ? image.resize({ width: 1280 })
          : image.resize({ height: 1280 })
        : image;
    const jpeg = resized.toJPEG(70);
    const base64 = jpeg.toString('base64');
    if (!base64) return null;
    shotSeq += 1;
    // 诊断模式：截图落盘，供选择器校准
    if (DEBUG && getDebugDir()) {
      try {
        fs.writeFileSync(path.join(getDebugDir(), `shot_${String(shotSeq).padStart(3, '0')}.jpg`), jpeg);
      } catch {
        // 忽略写盘失败
      }
    }
    return {
      id: `shot_${shotSeq}`,
      platform,
      url,
      base64,
      at: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** 截图入队（超限丢弃最旧并计数） */
export function enqueueShot(shot: MiningShot): void {
  if (shotQueue.length >= MAX_SHOT_QUEUE) {
    shotQueue.shift();
    shotsDropped += 1;
  }
  shotQueue.push(shot);
  setStatus({ shotsPending: shotQueue.length, shotsDropped });
}

/** 渲染层拉走全部待分析截图（拉走即从队列移除，交由渲染层 OCR + AI 分析） */
export function pullShots(): MiningShot[] {
  const shots = shotQueue.splice(0, shotQueue.length);
  setStatus({ shotsPending: 0 });
  return shots;
}

export function clearShots(): void {
  shotQueue.length = 0;
  shotsDropped = 0;
  setStatus({ shotsPending: 0, shotsDropped: 0 });
}
