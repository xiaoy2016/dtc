/**
 * 截图指纹去重单测（T-AC-005 · ADR-0025）
 *
 * 覆盖：normalizeContentKey 复用（同内容异参数同键——与 cursor 同源）/
 * detail 24h 新鲜期命中跳过与过期重截刷新（shotCount 累计、lastShotAt 重新起算）/
 * comment 段数上限 3 与无时间豁免 / 组隔离（账号+platform+公域）/
 * feed/search 入口页旁路不拦不记 / 容量护栏 5000 LRU 淘汰最旧 /
 * 持久化往返（fingerprintReload——崩溃/次日重跑恢复消费）与畸形/损坏文件容错、
 * 原子写无 tmp 残留 / captureShot 接线（同内容第 4 张拦截返回 null、
 * skippedByFingerprint 计数进 MiningCruiseStatus、clearShots 归零而指纹跨批次保留）。
 * cruise-recovery / 注入 / 迁移框架用例与本文件无关（任务约束：不许动）。
 */
import '../b2b/helpers/mock-electron'; // 必须首行：electron mock（userData 指向每文件独立临时目录）
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BrowserContainer } from '../../client/services/publish/browser/container';
import {
  DETAIL_FRESH_TTL_MS,
  MAX_COMMENT_SHOTS_PER_CONTENT,
  MAX_FINGERPRINT_ENTRIES,
  fingerprintAllows,
  fingerprintRecord,
  fingerprintReload,
} from '../../client/services/mining/shot-fingerprint';
import { captureShot, clearShots, shotsMetrics } from '../../client/services/mining/shot-queue';
import { getCruiseStatus } from '../../client/services/mining/run-state';

const fpFile = () => path.join(app.getPath('userData'), 'mining-fingerprint.json');
const T0 = new Date('2026-11-15T08:00:00.000Z').getTime();

/** 伪造执行窗容器（与 shot-queue.test.ts 同款：capturePage 返回固定 JPEG buffer） */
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

beforeEach(() => {
  fs.rmSync(fpFile(), { force: true }); // 清盘 + 丢弃内存缓存（等价进程级新起点）
  fingerprintReload();
});

describe('同源内容键（normalizeContentKey 复用 · 与 cursor 同键）', () => {
  it('同内容异参数（?xsec_token 等尾巴）归一同键——异 URL 查询命中已截指纹', () => {
    fingerprintRecord({
      platform: 'RedNote',
      accountId: 'acc_1',
      url: 'https://www.xiaohongshu.com/explore/abc?xsec_token=t#comment',
      sourceKind: 'detail',
      runId: 'run_a',
      now: T0,
    });
    expect(
      fingerprintAllows({
        platform: 'RedNote',
        accountId: 'acc_1',
        url: 'https://www.xiaohongshu.com/explore/abc',
        sourceKind: 'detail',
        now: T0 + 1000,
      })
    ).toBe(false);
  });
});

describe('detail · 24h 新鲜期', () => {
  const input = {
    platform: 'TikTok',
    accountId: 'acc_1',
    url: 'https://www.douyin.com/video/1',
    sourceKind: 'detail' as const,
  };

  it('24h 内已截跳过；>24h 允许重截一次并刷新指纹（lastShotAt 重新起算、shotCount 累计）', () => {
    fingerprintRecord({ ...input, runId: 'run_a', now: T0 });
    expect(fingerprintAllows({ ...input, now: T0 + DETAIL_FRESH_TTL_MS - 1 })).toBe(false);
    expect(fingerprintAllows({ ...input, now: T0 + DETAIL_FRESH_TTL_MS + 1 })).toBe(true);
    // 重截并刷新：新鲜期重新起算 + runId 更新
    fingerprintRecord({ ...input, runId: 'run_b', now: T0 + DETAIL_FRESH_TTL_MS + 1 });
    expect(fingerprintAllows({ ...input, now: T0 + 2 * DETAIL_FRESH_TTL_MS })).toBe(false);
    expect(fingerprintAllows({ ...input, now: T0 + 2 * DETAIL_FRESH_TTL_MS + 2 })).toBe(true);
    const raw = JSON.parse(fs.readFileSync(fpFile(), 'utf-8')) as {
      groups: Record<string, { contentId: string; sourceKind: string; shotCount: number; runId: string }[]>;
    };
    expect(raw.groups['acc_1|TikTok'][0]).toMatchObject({
      contentId: 'https://www.douyin.com/video/1',
      sourceKind: 'detail',
      shotCount: 2,
      runId: 'run_b',
    });
  });

  it('lastShotAt 畸形不可解析 → 视为过期允许重截（不永久锁死）', () => {
    fs.writeFileSync(
      fpFile(),
      JSON.stringify({ groups: { 'acc_1|TikTok': [{ contentId: 'https://www.douyin.com/video/1', sourceKind: 'detail', lastShotAt: '', shotCount: 1, runId: 'run_old' }] } }),
      'utf-8'
    );
    fingerprintReload();
    expect(fingerprintAllows({ ...input, now: T0 })).toBe(true);
  });
});

describe('comment · 段数上限', () => {
  const input = {
    platform: 'TikTok',
    accountId: 'acc_1',
    url: 'https://www.douyin.com/video/2',
    sourceKind: 'comment' as const,
  };

  it('同内容键默认上限 3 段：前 3 次放行、第 4 次拦截', () => {
    for (let i = 0; i < MAX_COMMENT_SHOTS_PER_CONTENT; i++) {
      expect(fingerprintAllows({ ...input, now: T0 + i * 1000 })).toBe(true);
      fingerprintRecord({ ...input, runId: 'run_a', now: T0 + i * 1000 });
    }
    expect(fingerprintAllows({ ...input, now: T0 + 60_000 })).toBe(false);
  });

  it('无时间豁免：次日（+48h，新批次语义）同一内容仍拦——防评论区滚动反复', () => {
    for (let i = 0; i < MAX_COMMENT_SHOTS_PER_CONTENT; i++) {
      fingerprintRecord({ ...input, runId: 'run_a', now: T0 + i * 1000 });
    }
    expect(fingerprintAllows({ ...input, now: T0 + 48 * 60 * 60 * 1000 })).toBe(false);
  });
});

describe('组隔离（账号+platform 二维 · 公域独立）', () => {
  it('同内容键在不同账号/平台/公域各自独立计数', () => {
    const input = {
      platform: 'TikTok',
      accountId: 'acc_1',
      url: 'https://s.com/v/1',
      sourceKind: 'comment' as const,
    };
    for (let i = 0; i < MAX_COMMENT_SHOTS_PER_CONTENT; i++) {
      fingerprintRecord({ ...input, runId: 'run_a', now: T0 + i * 1000 });
    }
    expect(fingerprintAllows({ ...input, now: T0 })).toBe(false); // acc_1|TikTok 达上限
    expect(fingerprintAllows({ platform: 'TikTok', accountId: 'acc_2', url: input.url, sourceKind: 'comment', now: T0 })).toBe(true);
    expect(fingerprintAllows({ platform: 'RedNote', accountId: 'acc_1', url: input.url, sourceKind: 'comment', now: T0 })).toBe(true);
    expect(fingerprintAllows({ platform: 'TikTok', url: input.url, sourceKind: 'comment', now: T0 })).toBe(true); // 公域组
  });
});

describe('feed/search 入口页旁路', () => {
  it('不拦不记：入口页不是内容单元，记录调用被忽略且不落盘', () => {
    const input = { platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/feed', now: T0 };
    expect(fingerprintAllows({ ...input, sourceKind: 'feed' })).toBe(true);
    expect(fingerprintAllows({ ...input, sourceKind: 'search' })).toBe(true);
    fingerprintRecord({ ...input, sourceKind: 'feed', runId: 'run_a' });
    expect(fs.existsSync(fpFile())).toBe(false); // 未写盘
  });
});

describe('容量护栏（每组上限 5000 · 超限淘汰最旧）', () => {
  it('满组再写入 → 组大小恒 5000、最旧淘汰、最新移尾（LRU）', () => {
    // 直接 seed 文件避免 5000 次逐条落盘（loadFingerprints 懒加载容错口径一致）
    const entries = Array.from({ length: MAX_FINGERPRINT_ENTRIES }, (_, i) => ({
      contentId: `https://s.com/v/${i + 1}`,
      sourceKind: 'comment',
      lastShotAt: new Date(T0 - 3600_000).toISOString(),
      shotCount: 1,
      runId: 'run_old',
    }));
    fs.writeFileSync(fpFile(), JSON.stringify({ groups: { 'acc_1|TikTok': entries } }, null, 2), 'utf-8');
    fingerprintReload();
    fingerprintRecord({
      platform: 'TikTok',
      accountId: 'acc_1',
      url: 'https://s.com/v/new',
      sourceKind: 'comment',
      runId: 'run_new',
      now: T0,
    });
    const raw = JSON.parse(fs.readFileSync(fpFile(), 'utf-8')) as {
      groups: Record<string, { contentId: string }[]>;
    };
    const g = raw.groups['acc_1|TikTok'];
    expect(g).toHaveLength(MAX_FINGERPRINT_ENTRIES);
    expect(g[0].contentId).toBe('https://s.com/v/2'); // 最旧的 v/1 被淘汰
    expect(g[g.length - 1].contentId).toBe('https://s.com/v/new'); // 最新移尾
    expect(g.map((e) => e.contentId)).not.toContain('https://s.com/v/1');
  });
});

describe('持久化与恢复消费（崩溃/次日重跑）', () => {
  it('record 落盘 → fingerprintReload（模拟进程重启）后指纹仍拦截', () => {
    fingerprintRecord({
      platform: 'TikTok',
      accountId: 'acc_1',
      url: 'https://s.com/v/1',
      sourceKind: 'detail',
      runId: 'run_a',
      now: T0,
    });
    fingerprintReload();
    expect(
      fingerprintAllows({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', sourceKind: 'detail', now: T0 + 1000 })
    ).toBe(false);
  });

  it('畸形条目跳过不抛（shotCount 跨重启累计）；损坏文件从空开始；原子写无 tmp 残留', () => {
    fs.writeFileSync(
      fpFile(),
      JSON.stringify({ groups: { 'acc_1|TikTok': [{ contentId: '' }, null, 'junk', { contentId: 'https://s.com/ok', sourceKind: 'comment', lastShotAt: new Date(T0).toISOString(), shotCount: 2, runId: 'run_old' }] } }),
      'utf-8'
    );
    fingerprintReload();
    const input = { platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/ok', sourceKind: 'comment' as const };
    expect(fingerprintAllows({ ...input, now: T0 + 1000 })).toBe(true);
    fingerprintRecord({ ...input, runId: 'run_a', now: T0 + 2000 }); // 读入 shotCount=2 累计到 3 → 达上限
    expect(fingerprintAllows({ ...input, now: T0 + 3000 })).toBe(false);
    // 损坏文件从空开始不抛
    fs.writeFileSync(fpFile(), '{ broken json', 'utf-8');
    fingerprintReload();
    expect(fingerprintAllows({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/any', sourceKind: 'detail', now: T0 })).toBe(true);
    // tmp+rename 原子写无残留
    fingerprintRecord({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/any', sourceKind: 'detail', runId: 'run_a', now: T0 });
    expect(fs.existsSync(fpFile() + '.tmp')).toBe(false);
  });
});

describe('captureShot 接线（T-AC-005 · 入队前查 + 计数透出）', () => {
  it('同内容 comment 第 4 张起拦截返回 null；skippedByFingerprint 进 MiningCruiseStatus；clearShots 归零而指纹跨批次保留', async () => {
    clearShots('run_fp_wire');
    expect(getCruiseStatus().skippedByFingerprint).toBe(0);
    const shot = (overrides: Partial<Parameters<typeof captureShot>[0]> = {}) =>
      captureShot({ container: makeContainer(), platform: 'TikTok', url: 'https://www.douyin.com/video/wire', sourceKind: 'comment', ...overrides });
    for (let i = 0; i < MAX_COMMENT_SHOTS_PER_CONTENT; i++) {
      await expect(shot()).resolves.not.toBeNull();
    }
    const m = shotsMetrics();
    expect(m.enqueued).toBe(MAX_COMMENT_SHOTS_PER_CONTENT);
    // 达上限：不出图不入队（手动两步模式同经 captureShot，不豁免）
    await expect(shot()).resolves.toBeNull();
    expect(getCruiseStatus().skippedByFingerprint).toBe(1);
    await expect(shot({ postId: 'manual_drill' })).resolves.toBeNull(); // 手动模式同样拦
    expect(getCruiseStatus().skippedByFingerprint).toBe(2);
    // 新批次：计数归零，指纹记忆跨批次仍在（第二道防线——cursor 丢失后仍挡重复截图）
    clearShots('run_fp_wire_2');
    expect(getCruiseStatus().skippedByFingerprint).toBe(0);
    await expect(shot()).resolves.toBeNull();
    expect(getCruiseStatus().skippedByFingerprint).toBe(1);
  });

  it('detail 同内容 24h 内重复截图被拦并计数（sourceKind 各自独立指纹）', async () => {
    clearShots('run_fp_detail');
    const base = { container: makeContainer(), platform: 'TikTok', url: 'https://www.douyin.com/video/d1' };
    await expect(captureShot({ ...base, sourceKind: 'detail' })).resolves.not.toBeNull();
    await expect(captureShot({ ...base, sourceKind: 'comment' })).resolves.not.toBeNull(); // 同内容不同形态独立计数
    await expect(captureShot({ ...base, sourceKind: 'detail' })).resolves.toBeNull();
    await expect(captureShot({ ...base, sourceKind: 'feed' })).resolves.not.toBeNull(); // 入口页旁路
    expect(getCruiseStatus().skippedByFingerprint).toBe(1);
  });
});
