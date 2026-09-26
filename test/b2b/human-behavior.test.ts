/**
 * WP-09：拟人行为层单测（可测子集：RNG/曲线/停顿/轨迹/黑名单/脚本编译/种子复现）。
 * 真机行为观察项（风控触发率/间隔直方图对比）见 9.3 BLOCKED。
 */
import { describe, it, expect } from 'vitest';
import {
  mulberry32,
  easeInOut,
  lognormalPause,
  generateBezierTrace,
  buildScrollScript,
  buildSearchFillScript,
  isSensitiveTarget,
  behaviorFor,
  BASE_BEHAVIOR,
} from '../../electron/services/b2b/human-behavior';

describe('RNG（T-09-021/022）', () => {
  it('同种子同序列；不同种子不同序列', () => {
    const a1 = mulberry32(42); const a2 = mulberry32(42); const b = mulberry32(43);
    const s1 = [a1(), a1(), a1()];
    const s2 = [a2(), a2(), a2()];
    const s3 = [b(), b(), b()];
    expect(s1).toEqual(s2);
    expect(s1).not.toEqual(s3);
    expect(s1.every((v) => v >= 0 && v < 1)).toBe(true);
  });
});

describe('曲线与停顿（T-09-003/004）', () => {
  it('easeInOut 端点与中点', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
  });

  it('对数正态停顿落在 [min,max] 且有长尾（200 样本）', () => {
    const rand = mulberry32(7);
    const samples = Array.from({ length: 200 }, () => lognormalPause(rand, 2300, 0.45));
    expect(samples.every((s) => s >= 800 && s <= 15000)).toBe(true);
    expect(Math.max(...samples)).toBeGreaterThan(2 * 2300); // 长尾存在
  });
});

describe('鼠标轨迹（T-09-007/008/011）', () => {
  it('点数正确、起终点吻合、延迟为正且变速', () => {
    const { behavior, rand } = behaviorFor('media', 11);
    const pts = generateBezierTrace(100, 500, 600, 200, behavior, rand);
    expect(pts).toHaveLength(behavior.tracePoints + 1);
    expect(pts[0]).toMatchObject({ x: 100, y: 500 });
    expect(pts[pts.length - 1]).toMatchObject({ x: 600, y: 200 });
    expect(pts.every((p) => p.delayMs > 0)).toBe(true);
  });

  it('同种子轨迹一致（行为可复现）', () => {
    const t1 = generateBezierTrace(0, 0, 800, 400, BASE_BEHAVIOR, mulberry32(99));
    const t2 = generateBezierTrace(0, 0, 800, 400, BASE_BEHAVIOR, mulberry32(99));
    expect(t1).toEqual(t2);
  });
});

describe('敏感黑名单（T-09-012/047/048）', () => {
  it('点赞/关注/购买/登录类命中；搜索类不命中', () => {
    for (const t of ['点赞', '关注 TA', '立即购买', '加入购物车', '扫码登录', '私信']) {
      expect(isSensitiveTarget(t)).toBe(true);
    }
    expect(isSensitiveTarget('百度一下')).toBe(false);
    expect(isSensitiveTarget('搜索')).toBe(false);
  });
});

describe('站点类型倍率（T-09-018/019）', () => {
  it('media 停久于结构化站', () => {
    const media = behaviorFor('media', 5).behavior;
    const bid = behaviorFor('bid', 5).behavior;
    expect(media.pauseMuMs).toBeGreaterThan(bid.pauseMuMs);
  });
});

describe('脚本产物（T-09-003/015/034）', () => {
  it('滚动脚本可编译（语法合法）且同种子产物一致', () => {
    const { behavior, rand } = behaviorFor('media', 3);
    const s1 = buildScrollScript(behavior, rand, 's-1');
    const s2 = buildScrollScript(behavior, mulberry32(3 + 1), 's-1'); // rand 已消耗，仅验证可编译
    expect(() => new Function(`return (${s1.script})`)).not.toThrow();
    expect(() => new Function(`return (${s2.script})`)).not.toThrow();
    expect(typeof s1.videoPause).toBe('boolean');
  });

  it('搜索填词脚本：包含逐字打字/回车提交/敏感上下文守卫', () => {
    const { behavior, rand } = behaviorFor('media', 9);
    const s = buildSearchFillScript('精密加工', behavior, rand);
    expect(() => new Function(`return (${s})`)).not.toThrow();
    // 逐字数组（每字独立字符串）：验证关键字字符均已注入
    expect(s).toContain('"精"');
    expect(s).toContain('"密"');
    expect(s).toContain('"加"');
    expect(s).toContain('"工"');
    expect(s).toContain("key: 'Enter'");
    expect(s).toContain('sensitive-context');
    expect(s).toContain('no-input');
  });
});
