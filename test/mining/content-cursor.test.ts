/**
 * 断点记忆 content-cursor 单测（T-AC-004 · ADR-0024）
 *
 * 覆盖：normalizeContentKey 归一化（去参数/fragment/尾部斜杠/解析失败回退）/
 * mark→has 命中与跨 runId 刷新（LRU 移尾）/ 容量淘汰（5001 条淘汰最旧）/
 * 持久化往返（cursorReload——崩溃/次日重跑恢复消费）与畸形/缺字段容错 /
 * cursorReset 过滤维度（组级/平台级/账号级/全清）/ run-state.json 无 cursor
 * 字段兼容（两文件互不干扰）/ skippedByCursor 契约零值就位。
 * cruise-recovery / 注入 / 迁移框架用例与本文件无关（任务约束：不许动）。
 */
import '../b2b/helpers/mock-electron'; // 必须首行：electron mock（userData 指向每文件独立临时目录）
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_CURSOR_ENTRIES,
  cursorHas,
  cursorMarkCaptured,
  cursorReload,
  cursorReset,
  cursorSize,
  normalizeContentKey,
} from '../../client/services/mining/content-cursor';
import { checkInterruptedRun, getCruiseStatus } from '../../client/services/mining/run-state';

const userData = () => app.getPath('userData');
const cursorFile = () => path.join(userData(), 'mining-cursor.json');

/** 直接写游标文件（容量淘汰用例避免 5001 次逐条落盘；loadCursor 懒加载兜底容错口径一致） */
function seedCursorFile(entries: { contentId: string; lastCapturedAt: string; runId: string }[], groupKey = 'acc_1|TikTok'): void {
  fs.writeFileSync(
    cursorFile(),
    JSON.stringify({ groups: { [groupKey]: entries } }, null, 2),
    'utf-8'
  );
}

beforeEach(() => {
  cursorReset(); // 清内存缓存并落空盘（等价进程级新起点）
});

describe('normalizeContentKey 键归一化（ADR-0024 同内容异参数归一）', () => {
  it('去 query 参数与 fragment、去尾部斜杠——同内容异 URL 归一为同键', () => {
    expect(normalizeContentKey('https://www.douyin.com/video/123?from=search')).toBe(
      'https://www.douyin.com/video/123'
    );
    expect(normalizeContentKey('https://www.douyin.com/video/123')).toBe(
      'https://www.douyin.com/video/123'
    );
    expect(normalizeContentKey('https://www.xiaohongshu.com/explore/abc?xsec_token=t#comment')).toBe(
      'https://www.xiaohongshu.com/explore/abc'
    );
    expect(normalizeContentKey('https://www.kuaishou.com/short-video/xyz/')).toBe(
      'https://www.kuaishou.com/short-video/xyz'
    );
    expect(normalizeContentKey('https://example.com/a/b/#anchor')).toBe('https://example.com/a/b');
  });

  it('解析失败回退去 fragment 原串（非标准 URL 不丢弃，退化降级）', () => {
    expect(normalizeContentKey('not-a-url')).toBe('not-a-url');
    expect(normalizeContentKey('/video/123#frag')).toBe('/video/123');
  });
});

describe('记录与消费（cursorMarkCaptured / cursorHas）', () => {
  it('mark 后同账号同平台命中；跨批次（不同 runId 的新查询）仍命中', () => {
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://www.douyin.com/video/1', runId: 'run_a' });
    // 跨批次消费：新 runId（模拟次日重跑）查询同一内容
    expect(cursorHas('TikTok', 'acc_1', 'https://www.douyin.com/video/1')).toBe(true);
    expect(cursorHas('TikTok', 'acc_1', 'https://www.douyin.com/video/1?from=x')).toBe(true); // 异参数同键
  });

  it('组隔离：不同账号、不同平台互不影响（公域巡逻独立组）', () => {
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', runId: 'run_a' });
    expect(cursorHas('TikTok', 'acc_2', 'https://s.com/v/1')).toBe(false);
    expect(cursorHas('RedNote', 'acc_1', 'https://s.com/v/1')).toBe(false);
    expect(cursorHas('TikTok', undefined, 'https://s.com/v/1')).toBe(false);
    cursorMarkCaptured({ platform: 'TikTok', url: 'https://s.com/v/1', runId: 'run_a' });
    expect(cursorHas('TikTok', undefined, 'https://s.com/v/1')).toBe(true);
  });

  it('重浏览刷新 lastCapturedAt 与 runId 并 LRU 移尾（刷新项不被容量淘汰）', () => {
    const entries = Array.from({ length: MAX_CURSOR_ENTRIES }, (_, i) => ({
      contentId: `https://s.com/v/${i + 1}`,
      lastCapturedAt: '2026-11-14T00:00:00.000Z',
      runId: 'run_old',
    }));
    seedCursorFile(entries);
    cursorReload();
    // 刷新最旧的第 1 条（移尾），再写入第 5001 条 → 淘汰的是第 2 条而非第 1 条
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', runId: 'run_new' });
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/5001', runId: 'run_new' });
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/1')).toBe(true);
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/2')).toBe(false);
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/5001')).toBe(true);
  });
});

describe('容量护栏（每组上限 5000 · 超限淘汰最旧）', () => {
  it('满组再写入 → 组大小恒 5000 且淘汰最旧、保留最新', () => {
    const entries = Array.from({ length: MAX_CURSOR_ENTRIES }, (_, i) => ({
      contentId: `https://s.com/v/${i + 1}`,
      lastCapturedAt: '2026-11-14T00:00:00.000Z',
      runId: 'run_old',
    }));
    seedCursorFile(entries);
    cursorReload();
    expect(cursorSize()).toBe(MAX_CURSOR_ENTRIES);
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/new', runId: 'run_new' });
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/1')).toBe(false); // 最旧被淘汰
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/2')).toBe(true);
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/new')).toBe(true);
    expect(cursorSize()).toBe(MAX_CURSOR_ENTRIES);
  });
});

describe('持久化与恢复消费（崩溃/次日重跑）', () => {
  it('mark 落盘 → cursorReload（模拟进程重启）后 cursor 仍命中；commentCursor 占位与传值', () => {
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', runId: 'run_a' });
    cursorMarkCaptured({
      platform: 'RedNote',
      accountId: 'acc_2',
      url: 'https://s.com/n/2',
      runId: 'run_a',
      commentCursor: 'page-3',
    });
    cursorReload(); // 丢弃内存缓存重读盘
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/1')).toBe(true);
    expect(cursorHas('RedNote', 'acc_2', 'https://s.com/n/2')).toBe(true);
    const raw = JSON.parse(fs.readFileSync(cursorFile(), 'utf-8')) as {
      groups: Record<string, { contentId: string; lastCapturedAt: string; runId: string; commentCursor: string | null }[]>;
    };
    expect(raw.groups['acc_1|TikTok'][0]).toMatchObject({
      contentId: 'https://s.com/v/1',
      runId: 'run_a',
      commentCursor: null, // 现有采集无评论分页语义，null 占位
    });
    expect(raw.groups['acc_2|RedNote'][0].commentCursor).toBe('page-3');
    expect(raw.groups['acc_1|TikTok'][0].lastCapturedAt).toBeTruthy();
  });

  it('畸形/缺字段容错：坏条目跳过不抛、groups 缺失从空开始、原子写不留 tmp 残留', () => {
    fs.writeFileSync(
      cursorFile(),
      JSON.stringify({ groups: { 'acc_1|TikTok': [{ contentId: '' }, null, { contentId: 'https://s.com/ok', lastCapturedAt: '2026-11-14T00:00:00.000Z' }], 'bad': 'not-an-array' } }),
      'utf-8'
    );
    cursorReload();
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/ok')).toBe(true); // 合法条目保留
    expect(cursorSize()).toBe(1);
    cursorReset();
    fs.writeFileSync(cursorFile(), '{ broken json', 'utf-8');
    cursorReload();
    expect(cursorSize()).toBe(0); // 损坏文件从空开始不抛
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/9', runId: 'run_a' });
    expect(fs.existsSync(cursorFile() + '.tmp')).toBe(false); // tmp+rename 原子写
  });
});

describe('显式重置（cursorReset · 用户显式操作 API，入口留 T-AC-007）', () => {
  it('组级/平台级/账号级/全清四个维度', () => {
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', runId: 'run_a' });
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_2', url: 'https://s.com/v/2', runId: 'run_a' });
    cursorMarkCaptured({ platform: 'RedNote', accountId: 'acc_1', url: 'https://s.com/n/3', runId: 'run_a' });
    cursorReset({ platform: 'TikTok', accountId: 'acc_1' });
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/1')).toBe(false);
    expect(cursorHas('TikTok', 'acc_2', 'https://s.com/v/2')).toBe(true);
    expect(cursorHas('RedNote', 'acc_1', 'https://s.com/n/3')).toBe(true);
    cursorReset({ platform: 'TikTok' });
    expect(cursorHas('TikTok', 'acc_2', 'https://s.com/v/2')).toBe(false);
    expect(cursorHas('RedNote', 'acc_1', 'https://s.com/n/3')).toBe(true);
    cursorMarkCaptured({ platform: 'Kuaishou', accountId: 'acc_1', url: 'https://s.com/k/4', runId: 'run_a' });
    cursorReset({ accountId: 'acc_1' });
    expect(cursorHas('RedNote', 'acc_1', 'https://s.com/n/3')).toBe(false);
    expect(cursorHas('Kuaishou', 'acc_1', 'https://s.com/k/4')).toBe(false);
    cursorReset();
    expect(cursorSize()).toBe(0);
  });
});

describe('run-state 兼容与契约零值（旧文件无 cursor 字段可升级）', () => {
  it('mining-run-state.json（无 cursor 字段）与游标文件互不干扰：中断恢复语义原样、cursor 独立生效', () => {
    fs.writeFileSync(
      path.join(userData(), 'mining-run-state.json'),
      JSON.stringify({
        runId: 'run_old',
        status: { running: true, phase: 'cruising', detail: '巡航中', targetsDone: 1, targetsTotal: 3, collected: 0, qualified: 0, failed: 0, shotsPending: 0, shotsDropped: 0 },
        at: Date.now(),
      }),
      'utf-8'
    );
    // run-state 旧文件读取不受 cursor 模块影响
    expect(checkInterruptedRun()?.runId).toBe('run_old');
    // cursor 写入走独立文件，不触碰 run-state.json
    cursorMarkCaptured({ platform: 'TikTok', accountId: 'acc_1', url: 'https://s.com/v/1', runId: 'run_a' });
    expect(JSON.parse(fs.readFileSync(path.join(userData(), 'mining-run-state.json'), 'utf-8'))).toHaveProperty('runId', 'run_old');
    expect(fs.existsSync(cursorFile())).toBe(true);
    expect(cursorHas('TikTok', 'acc_1', 'https://s.com/v/1')).toBe(true);
  });

  it('skippedByCursor 契约零值就位（MiningCruiseStatus 初始状态）', () => {
    expect(getCruiseStatus().skippedByCursor).toBe(0);
  });
});
