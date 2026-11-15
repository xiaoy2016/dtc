/**
 * 截图管线单测（T-AC-002 · ADR-0022）
 *
 * 覆盖：落盘命名与文件存在 / ShotMeta 元数据完整 / pullShots 出队 + pulled 计数 /
 * getShotImage 按需读图 / 内存队列护栏（80）与磁盘护栏（200）+ dropped /
 * ack 回写统计（verdict/confidence/ocrFailureRate）/ runId.jsonl 追加存证 /
 * cruise 指标透出（指标变化同步 MiningCruiseStatus.shots）
 *
 * T-AC-005 最小适配说明：shoot 助手改为每次调用用唯一 URL——截图指纹（ADR-0025）
 * 会拦截同内容键的重复截图（comment 3 段上限），而护栏/统计用例的语义是
 * 「不同内容各截一张」，断言零改动；指纹去重行为本体见 shot-fingerprint.test.ts。
 */
import '../b2b/helpers/mock-electron'; // 必须第一行：electron mock（userData 指向临时目录）
import { app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BrowserContainer } from '../../client/services/publish/browser/container';
import type { ShotMeta } from '../../client/services/mining/types';
import {
  captureShot,
  clearShots,
  getShotImage,
  pullShots,
  reportShotAnalysis,
  shotsMetrics,
} from '../../client/services/mining/shot-queue';
import { getCruiseStatus } from '../../client/services/mining/run-state';

const userData = app.getPath('userData');
let runCounter = 0;
let runId = '';
/** shoot 调用计数：每次唯一 URL，避免触发 T-AC-005 指纹同键拦截 */
let shootSeq = 0;

/** 伪造执行窗容器：capturePage 返回固定 NativeImage 形状（800x600 → toJPEG 固定 buffer） */
function makeContainer(): BrowserContainer {
  const fakeImage = {
    getSize: () => ({ width: 800, height: 600 }),
    resize: () => fakeImage,
    toJPEG: () => Buffer.from('fake-jpeg-data'),
  };
  return {
    win: {
      isDestroyed: () => false,
      webContents: { capturePage: async () => fakeImage },
    },
  } as unknown as BrowserContainer;

}

async function shoot(overrides: Partial<Parameters<typeof captureShot>[0]> = {}): Promise<ShotMeta> {
  shootSeq += 1;
  const meta = await captureShot({
    container: makeContainer(),
    platform: 'TikTok',
    url: `https://www.douyin.com/video/${shootSeq}`,
    sourceKind: 'comment',
    ...overrides,
  });
  expect(meta).not.toBeNull();
  return meta as ShotMeta;
}

beforeEach(() => {
  runCounter += 1;
  runId = `run_test_${runCounter}`;
  clearShots(runId);
});

describe('captureShot 落盘存证（T-AC-002）', () => {
  it('落盘文件名 seq-<平台>-<时间戳>.jpg，文件真实存在，目录按 runId 归档', async () => {
    const meta = await shoot();
    expect(path.basename(meta.filePath)).toMatch(/^0001-TikTok-\d+\.jpg$/);
    expect(meta.filePath).toContain(path.join(userData, 'screenshots', runId));
    expect(fs.existsSync(meta.filePath)).toBe(true);
  });

  it('ShotMeta 元数据完整（id/runId/platform/accountId/url/sourceKind/filePath/capturedAt/seq）', async () => {
    // 显式指定 URL 断言元数据透传（shoot 助手默认生成唯一 URL 避开指纹同键拦截）
    const meta = await shoot({ accountId: 'acc_1', postId: 'video_9', url: 'https://www.douyin.com/video/1' });
    expect(meta.id).toBe('shot_1');
    expect(meta.runId).toBe(runId);
    expect(meta.platform).toBe('TikTok');
    expect(meta.accountId).toBe('acc_1');
    expect(meta.postId).toBe('video_9');
    expect(meta.url).toBe('https://www.douyin.com/video/1');
    expect(meta.sourceKind).toBe('comment');
    expect(meta.seq).toBe(1);
    expect(new Date(meta.capturedAt).getTime()).toBeGreaterThan(0);
    // base64 大字段不再随队列流转（队列只持元数据 + filePath）
    expect(Object.keys(meta)).not.toContain('base64');
  });

  it('seq 连续递增：id 与 seq 对齐（shot_<seq>）', async () => {
    // 新开一个模块态批次后再清空，模拟批次外（clearShots 只接受 runId，这里用正常流程验证连续 seq）
    const a = await shoot();
    const b = await shoot();
    expect(b.seq).toBe(a.seq + 1);
    expect(b.id).toBe(`shot_${b.seq}`);
  });
});

describe('pullShots 出队与 getShotImage 按需读图', () => {
  it('拉走即出队：pulled 计数、pending 归零、原图按 shotId 读取', async () => {
    const a = await shoot();
    await shoot();
    const shots = pullShots();
    expect(shots).toHaveLength(2);
    expect(shots[0].id).toBe(a.id);
    const m = shotsMetrics();
    expect(m.pending).toBe(0);
    expect(m.pulled).toBe(2);
    expect(m.enqueued).toBe(2);
    // 读图返回落盘内容（fake JPEG）的 base64
    expect(getShotImage(a.id)).toBe(Buffer.from('fake-jpeg-data').toString('base64'));
    // 未拉走的 shotId 无映射，读图返回空串
    expect(getShotImage('shot_999')).toBe('');
  });

  it('文件缺失（护栏淘汰）读图返回空串', async () => {
    const meta = await shoot();
    pullShots();
    fs.unlinkSync(meta.filePath);
    expect(getShotImage(meta.id)).toBe('');
  });
});

describe('双层护栏（内存队列 80 / 磁盘 200）', () => {
  it('内存队列护栏：第 81 张入队淘汰最旧，dropped 计数，不中断', async () => {
    for (let i = 0; i < 81; i++) await shoot();
    const m = shotsMetrics();
    expect(m.enqueued).toBe(81);
    expect(m.dropped).toBe(1);
    expect(m.pending).toBe(80);
    expect(pullShots()).toHaveLength(80);
  });

  it('磁盘护栏：第 201 张落盘淘汰最旧文件（seq1 删除、dropped=121、巡航不中断）', async () => {
    const first = await shoot();
    for (let i = 0; i < 200; i++) await shoot();
    // 最旧文件已被磁盘护栏删除
    expect(fs.existsSync(first.filePath)).toBe(false);
    const m = shotsMetrics();
    expect(m.enqueued).toBe(201);
    // 内存队列全程淘汰 121 张（201-80）；seq1 文件删除时已不在队列，不重复计 dropped
    expect(m.dropped).toBe(121);
    expect(m.pending).toBe(80);
    // 已拉走项被磁盘护栏淘汰后读图落空
    expect(pullShots()).toHaveLength(80);
  });
});

describe('ack 回写统计与 jsonl 存证（闭环）', () => {
  it('verdict 统计：qualified/not_qualified/failed + ocrFailureRate = failed/pulled', async () => {
    const [a, b, c] = [await shoot(), await shoot(), await shoot()];
    pullShots();
    reportShotAnalysis({ shotId: a.id, verdict: 'qualified', confidence: 0.82, summary: '张三：求装修报价' });
    reportShotAnalysis({ shotId: b.id, verdict: 'not_qualified' });
    reportShotAnalysis({ shotId: c.id, verdict: 'failed' });
    const m = shotsMetrics();
    expect(m.analyzed).toBe(3);
    expect(m.qualified).toBe(1);
    expect(m.failed).toBe(1);
    expect(m.ocrFailureRate).toBeCloseTo(1 / 3);
    // not_qualified 可推算：analyzed − qualified − failed = 1
    expect(m.analyzed - m.qualified - m.failed).toBe(1);
  });

  it('未拉取的 shotId 回写被忽略（防伪造污染统计）', async () => {
    await shoot();
    reportShotAnalysis({ shotId: 'shot_999', verdict: 'qualified' });
    const m = shotsMetrics();
    expect(m.analyzed).toBe(0);
    expect(m.qualified).toBe(0);
  });

  it('runId.jsonl 逐次追加：行数与内容可解析，confidence 钳制 0~1', async () => {
    const a = await shoot();
    const b = await shoot();
    pullShots();
    reportShotAnalysis({ shotId: a.id, verdict: 'qualified', confidence: 0.8, summary: '李四：全屋定制' });
    reportShotAnalysis({ shotId: b.id, verdict: 'failed', confidence: 2 }); // 越界钳制到 1
    const logFile = path.join(userData, 'screenshots', `${runId}.jsonl`);
    expect(fs.existsSync(logFile)).toBe(true);
    const lines = fs.readFileSync(logFile, 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const row0 = JSON.parse(lines[0]) as { shotId: string; verdict: string; confidence: number; summary: string };
    expect(row0.shotId).toBe(a.id);
    expect(row0.verdict).toBe('qualified');
    expect(row0.confidence).toBe(0.8);
    expect(row0.summary).toBe('李四：全屋定制');
    const row1 = JSON.parse(lines[1]) as { shotId: string; confidence: number };
    expect(row1.shotId).toBe(b.id);
    expect(row1.confidence).toBe(1);
  });
});

describe('cruise 指标透出（run-state 集成面）', () => {
  it('指标变化同步 MiningCruiseStatus.shots（兼容字段 shotsPending/shotsDropped 同步）', async () => {
    const a = await shoot();
    await shoot();
    pullShots();
    reportShotAnalysis({ shotId: a.id, verdict: 'failed' });
    const status = getCruiseStatus();
    const m = shotsMetrics();
    expect(status.shots).toEqual(m);
    expect(status.shotsPending).toBe(m.pending);
    expect(status.shotsDropped).toBe(m.dropped);
    expect(status.shots.enqueued).toBe(2);
    expect(status.shots.pulled).toBe(2);
    expect(status.shots.analyzed).toBe(1);
    expect(status.shots.failed).toBe(1);
    expect(status.shots.ocrFailureRate).toBeCloseTo(1 / 2);
  });

  it('新批次 clearShots 归零：队列/指标/兼容字段全复位（磁盘文件按 runId 隔离）', async () => {
    await shoot();
    pullShots();
    reportShotAnalysis({ shotId: 'shot_1', verdict: 'qualified' });
    const nextRun = `run_test_${runCounter + 100}`;
    clearShots(nextRun);
    const m = shotsMetrics();
    expect(m).toEqual({
      enqueued: 0,
      dropped: 0,
      pending: 0,
      pulled: 0,
      analyzed: 0,
      qualified: 0,
      failed: 0,
      ocrFailureRate: 0,
    });
    expect(getCruiseStatus().shotsPending).toBe(0);
    expect(getCruiseStatus().shotsDropped).toBe(0);
    // 上批已落盘文件不受新批次影响（按 runId 目录归档）
    expect(fs.existsSync(path.join(userData, 'screenshots', runId))).toBe(true);
  });
});
