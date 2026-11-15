/**
 * 截图队列（T-AC-002 · ADR-0022 落盘存证版——从 base64 内存流转升级为文件证据链）
 *
 * 职责：对前台可见的执行窗截图 → JPEG 落盘 userData/screenshots/<runId>/ →
 * 队列只持 ShotMeta（元数据 + filePath，base64 大字段不进内存队列）→ 渲染层
 * pullShots 拉走元数据 → getShotImage 按需读原图 → 本地 OCR + AI 分析 →
 * reportShotAnalysis ack 回写（统计 + runId.jsonl 追加存证）。
 * 主进程不做内容解析（架构铁律：不做爬虫）。
 *
 * 护栏双层正交：MAX_SHOT_QUEUE=80 管内存待分析队列积压；MAX_SHOTS_PER_RUN=200
 * 管单 run 磁盘文件总量（超限淘汰最旧并记 dropped，不中断巡航）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BrowserContainer } from '../publish/browser/container';
import { DEBUG, getDebugDir } from './debug';
import { setStatus } from './run-state';
import { fingerprintAllows, fingerprintRecord } from './shot-fingerprint';
import { zeroShotMetrics } from './types';
import type { ShotAnalysisReport, ShotMeta, ShotMetrics, ShotSourceKind } from './types';

/** 内存待分析队列上限（积压护栏：超限 shift 最旧并计 dropped） */
const MAX_SHOT_QUEUE = 80;
/** 磁盘护栏：单 run 落盘文件上限（超限删最旧文件，不中断巡航） */
const MAX_SHOTS_PER_RUN = 200;

let currentRunId: string | null = null;
let shotSeq = 0;
/** 待拉取队列（只持元数据，不含 base64） */
const shotQueue: ShotMeta[] = [];
/** 拉走后的 shotId → filePath（getShotImage 按需读图；文件被护栏淘汰后读图为空） */
const pulledFiles = new Map<string, string>();
/** 本 run 全部落盘的 meta（按 seq 有序；磁盘护栏从最旧开始淘汰） */
const runFiles: ShotMeta[] = [];
let metrics: ShotMetrics = zeroShotMetrics();
/** 本批次指纹命中跳过的重复截图数（T-AC-005 可观测；clearShots 随批次归零） */
let skippedByFingerprint = 0;

function screenshotsRoot(): string {
  return path.join(app.getPath('userData'), 'screenshots');
}

/** 分析存证 jsonl（userData/screenshots/<runId>.jsonl，append-only 调优依据） */
function analysisLogPath(): string {
  return path.join(screenshotsRoot(), `${currentRunId ?? 'unknown'}.jsonl`);
}

/** 指标变化同步 run 状态（巡航实时状态随既有轮询下发） */
function syncStatus(): void {
  const shots = shotsMetrics();
  setStatus({
    shotsPending: shots.pending,
    shotsDropped: shots.dropped,
    shots,
    skippedByFingerprint,
  });
}

/**
 * 新批次初始化：清上批残留队列与指标，设定落盘 runId（cruise.miningRun 开头调用）。
 * 批次结束指标保留（Agent get_comment_leads_stats 查询最近批次），下批开始归零。
 */
export function clearShots(runId: string): void {
  currentRunId = runId;
  shotSeq = 0;
  shotQueue.length = 0;
  pulledFiles.clear();
  runFiles.length = 0;
  metrics = zeroShotMetrics();
  skippedByFingerprint = 0;
  syncStatus();
}

/** 本批次指纹命中跳过的重复截图数（cruise 收尾日志与批次汇总读取） */
export function skippedShotsByFingerprint(): number {
  return skippedByFingerprint;
}

export interface CaptureShotInput {
  container: BrowserContainer;
  platform: string;
  url: string;
  accountId?: string;
  sourceKind?: ShotSourceKind;
  postId?: string;
}

/** 对执行窗截图：JPEG 落盘存证 → ShotMeta 入队（窗口须前台可见；批次外调用返回 null） */
export async function captureShot(input: CaptureShotInput): Promise<ShotMeta | null> {
  try {
    if (!currentRunId) return null;
    const { container, platform, url } = input;
    if (container.win.isDestroyed()) return null;
    const sourceKind: ShotSourceKind = input.sourceKind ?? 'comment';
    // T-AC-005 截图指纹去重（captureShot 入队前查，capturePage 之前——命中即不出图
    // 不入队，省截图动作）：detail 24h 新鲜期 / comment 3 段上限（规则集中注释见
    // shot-fingerprint.ts）；手动两步模式不豁免。第二道防线——cursor 丢失/淘汰/重置
    // 后仍挡住重复截图。跨批次指纹记忆持久，本批次跳过计数随 clearShots 归零。
    if (
      !fingerprintAllows({
        platform,
        ...(input.accountId ? { accountId: input.accountId } : {}),
        url,
        sourceKind,
      })
    ) {
      skippedByFingerprint += 1;
      syncStatus();
      return null;
    }
    const image = await container.win.webContents.capturePage();
    // 长边压缩到 1280，JPEG 质量 70——OCR 足够清晰且控制磁盘体积
    // 竖屏页面高度超限时也要压缩（长截图拖慢 OCR 传输与磁盘占用）
    const { width, height } = image.getSize();
    const resized =
      Math.max(width, height) > 1280
        ? width >= height
          ? image.resize({ width: 1280 })
          : image.resize({ height: 1280 })
        : image;
    const jpeg = resized.toJPEG(70);
    if (!jpeg.length) return null;
    shotSeq += 1;
    const dir = path.join(screenshotsRoot(), currentRunId);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(
      dir,
      `${String(shotSeq).padStart(4, '0')}-${platform}-${Date.now()}.jpg`
    );
    fs.writeFileSync(filePath, jpeg);
    // 诊断模式：额外落盘，供选择器校准（诊断失败不影响主流程）
    if (DEBUG && getDebugDir()) {
      try {
        fs.writeFileSync(path.join(getDebugDir(), `shot_${String(shotSeq).padStart(3, '0')}.jpg`), jpeg);
      } catch {
        // 忽略写盘失败
      }
    }
    const meta: ShotMeta = {
      id: `shot_${shotSeq}`,
      runId: currentRunId,
      platform,
      ...(input.accountId ? { accountId: input.accountId } : {}),
      url,
      sourceKind,
      ...(input.postId ? { postId: input.postId } : {}),
      filePath,
      capturedAt: new Date().toISOString(),
      seq: shotSeq,
    };
    runFiles.push(meta);
    enforceDiskGuard();
    enqueueShot(meta);
    // T-AC-005：成功入队后登记指纹（LRU 刷新移尾；护栏淘汰发生在入队之后，登记口径=已截过）
    fingerprintRecord({
      platform,
      ...(input.accountId ? { accountId: input.accountId } : {}),
      url,
      sourceKind,
      runId: currentRunId,
    });
    return meta;
  } catch {
    return null;
  }
}

/** 磁盘护栏：单 run 落盘超上限 → 删最旧文件（不中断巡航）；仍在待分析队列的项随淘汰计 dropped */
function enforceDiskGuard(): void {
  while (runFiles.length > MAX_SHOTS_PER_RUN) {
    const oldest = runFiles.shift()!;
    try {
      fs.unlinkSync(oldest.filePath);
    } catch {
      // 文件缺失不报错
    }
    pulledFiles.delete(oldest.id); // 已拉走项的读图映射随文件删除（渲染层读空按 failed 回写）
    const qi = shotQueue.findIndex((s) => s.id === oldest.id);
    if (qi >= 0) {
      // 仅当该截图还保有分析机会时才计 dropped（已被内存护栏淘汰的不重复计）
      shotQueue.splice(qi, 1);
      metrics.dropped += 1;
    }
  }
}

/** 截图入队（内存队列超限丢弃最旧并计数） */
function enqueueShot(shot: ShotMeta): void {
  if (shotQueue.length >= MAX_SHOT_QUEUE) {
    shotQueue.shift();
    metrics.dropped += 1;
  }
  shotQueue.push(shot);
  metrics.enqueued += 1;
  syncStatus();
}

/** 渲染层拉走全部待分析截图元数据（拉走即出队；原图经 getShotImage 按需读取） */
export function pullShots(): ShotMeta[] {
  const shots = shotQueue.splice(0, shotQueue.length);
  for (const s of shots) pulledFiles.set(s.id, s.filePath);
  metrics.pulled += shots.length;
  syncStatus();
  return shots;
}

/** 按需读取截图原图（JPEG base64；文件被护栏淘汰/缺失返回空串，渲染层按 failed 处理） */
export function getShotImage(shotId: string): string {
  const filePath = pulledFiles.get(shotId);
  if (!filePath) return '';
  try {
    return fs.readFileSync(filePath).toString('base64');
  } catch {
    return '';
  }
}

/** 渲染层分析回写（ack）：统计进 run 指标 + runId.jsonl 追加一行存证（不进 sqlite） */
export function reportShotAnalysis(report: ShotAnalysisReport): void {
  // 非本管线拉走的 shotId 忽略（防伪造/重放污染统计）
  if (!pulledFiles.has(report.shotId)) return;
  metrics.analyzed += 1;
  if (report.verdict === 'qualified') metrics.qualified += 1;
  if (report.verdict === 'failed') metrics.failed += 1;
  const line = JSON.stringify({
    at: new Date().toISOString(),
    shotId: report.shotId,
    verdict: report.verdict,
    ...(typeof report.confidence === 'number'
      ? { confidence: Math.max(0, Math.min(1, report.confidence)) }
      : {}),
    ...(report.summary ? { summary: report.summary } : {}),
  });
  try {
    fs.mkdirSync(screenshotsRoot(), { recursive: true });
    fs.appendFileSync(analysisLogPath(), line + '\n');
  } catch {
    // 存证写盘失败不影响统计
  }
  syncStatus();
}

/** 截图管线指标快照（run 级累计；pending/ocrFailureRate 实时推算） */
export function shotsMetrics(): ShotMetrics {
  return {
    ...metrics,
    pending: shotQueue.length,
    ocrFailureRate: metrics.pulled > 0 ? metrics.failed / metrics.pulled : 0,
  };
}
