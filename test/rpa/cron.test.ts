/**
 * cron 最小解析器回归测试（v14.0.2）
 *
 * 锁定：语法解析（步进/范围/列表）、vixie 日+星期并集语义、nextRun 冻结时钟计算、
 * 非法表达式 fail-fast。改动 cron.ts 必须同步本文件。
 */
import { describe, expect, it } from 'vitest';
import { parseCron, nextRun } from '../../packages/comment-rpa/src/cron';

/** 本地时区构造固定时刻（避免 CI 时区差异）：y/m/d h:min */
function at(y: number, m: number, d: number, h = 0, min = 0): number {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime();
}

describe('parseCron · 语法', () => {
  it('五段星号 → 全值集合', () => {
    const f = parseCron('* * * * *');
    expect(f.minute).toHaveLength(60);
    expect(f.hour).toHaveLength(24);
    expect(f.day).toHaveLength(31);
    expect(f.month).toHaveLength(12);
    expect(f.weekday).toHaveLength(7);
  });

  it('步进 */n', () => {
    expect(parseCron('*/15 * * * *').minute).toEqual([0, 15, 30, 45]);
    expect(parseCron('* */6 * * *').hour).toEqual([0, 6, 12, 18]);
  });

  it('范围与列表组合', () => {
    expect(parseCron('0 9-17/2 * 1,3,5 *').hour).toEqual([9, 11, 13, 15, 17]);
    expect(parseCron('0 0 * 1,3,5 1').month).toEqual([1, 3, 5]);
  });

  it('星期 7 归一为 0（周日）', () => {
    const f = parseCron('0 0 * * 0,7');
    expect(f.weekday).toEqual([0]);
  });

  it('非法表达式 fail-fast（段数/越界/格式/零步进）', () => {
    expect(() => parseCron('0 0 * * * *')).toThrow(/5 段/);
    expect(() => parseCron('60 * * * *')).toThrow(/越界/);
    expect(() => parseCron('0 0 32 * *')).toThrow(/越界/);
    expect(() => parseCron('abc * * * *')).toThrow(/非法/);
    expect(() => parseCron('*/0 * * * *')).toThrow(/步进/);
    expect(() => parseCron('0 13 * * 8')).toThrow(/越界/);
  });
});

describe('nextRun · 冻结时钟计算', () => {
  it('每分钟：严格大于 from（同分钟不原地触发）', () => {
    const from = at(2026, 12, 1, 9, 30);
    const next = nextRun('* * * * *', from)!;
    expect(new Date(next).getMinutes()).toBe(31);
  });

  it('每天 09:30：当天未到 → 当天触发；已过 → 明天', () => {
    const expr = '30 9 * * *';
    expect(new Date(nextRun(expr, at(2026, 12, 6, 8, 0))!).getHours()).toBe(9);
    const late = nextRun(expr, at(2026, 12, 6, 10, 0))!;
    expect(new Date(late).getDate()).toBe(7);
    expect(new Date(late).getHours()).toBe(9);
  });

  it('工作日 09:00（周一~周五）跳过周末', () => {
    // 2026-12-05 是周六
    const sat = nextRun('0 9 * * 1-5', at(2026, 12, 5, 12, 0))!;
    const d = new Date(sat);
    expect(d.getDay()).toBeGreaterThanOrEqual(1);
    expect(d.getDay()).toBeLessThanOrEqual(5);
    expect(d.getDate()).toBe(7); // 跳到周一 12-07
  });

  it('指定日期（日+月）跨年兜底：2 月 30 日不存在 → null', () => {
    expect(nextRun('0 0 30 2 *', at(2026, 1, 1))).toBeNull();
  });

  it('月内日越界（31 号）自动跳过小月', () => {
    const n = nextRun('0 0 31 * *', at(2026, 11, 30, 12, 0))!;
    const d = new Date(n);
    expect(d.getMonth() + 1).toBe(12);
    expect(d.getDate()).toBe(31);
  });

  it('日+星期双受限 → vixie 并集语义', () => {
    // 2026-12-07（周一）命中 weekday=1；2026-12-13（周日）不命中 day=7 但命中 weekday=0
    const expr = '0 9 7 * 1';
    const a = new Date(nextRun(expr, at(2026, 12, 6, 0, 0))!);
    expect(a.getDate()).toBe(7);
    const b = new Date(nextRun(expr, at(2026, 12, 12, 0, 0))!);
    expect(b.getDate()).toBe(14); // 13 日周日不满足 day=7，跳到下周 14 日周一
  });

  it('整点边界：小时已过分钟未过 → 本小时触发', () => {
    const n = nextRun('45 * * * *', at(2026, 12, 6, 9, 30))!;
    expect(new Date(n).getHours()).toBe(9);
    expect(new Date(n).getMinutes()).toBe(45);
  });

  it('小时进位：分钟无更晚匹配 → 下一匹配小时的 0 分', () => {
    const n = nextRun('0,10 9,18 * * *', at(2026, 12, 6, 9, 20))!;
    const d = new Date(n);
    expect(d.getHours()).toBe(18);
    expect(d.getMinutes()).toBe(0);
  });
});
