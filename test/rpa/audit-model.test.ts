/**
 * 审计模型回归测试（v13.0-T1 门禁重建）
 *
 * 被测：packages/comment-rpa/src/audit-model.ts（纯函数）
 * 目的：锁住审计条目构造口径与留存期计算（合规 ADR-0031：全链路留痕 + 数据留存期）。
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RETENTION_DAYS,
  makeAuditEntry,
  retentionCutoff,
} from '../../packages/comment-rpa/src/audit-model';
import type { ClockPort } from '../../packages/comment-rpa/src/ports';

/** 冻结时钟（确定性断言） */
const frozenClock: ClockPort = {
  now: () => '2026-12-06T00:00:00.000Z',
  nowMs: () => Date.parse('2026-12-06T00:00:00.000Z'),
};

describe('makeAuditEntry', () => {
  it('条目 id 含时间（36 进制）与序号，字段原样保留', () => {
    const e = makeAuditEntry({
      seq: 7,
      clock: frozenClock,
      runId: 'run-1',
      event: 'job-started',
      platform: 'PublicDouyin',
      scriptVersion: '1.0.0',
      detail: '开始采集',
    });
    expect(e.id).toBe(`rpaudit_${frozenClock.nowMs().toString(36)}_7`);
    expect(e).toMatchObject({
      runId: 'run-1',
      at: '2026-12-06T00:00:00.000Z',
      event: 'job-started',
      platform: 'PublicDouyin',
      scriptVersion: '1.0.0',
      detail: '开始采集',
    });
  });

  it('同 seq 不同时刻 id 不同（时间参与 id）', () => {
    const late: ClockPort = { now: frozenClock.now, nowMs: () => frozenClock.nowMs() + 1000 };
    const a = makeAuditEntry({ seq: 1, clock: frozenClock, runId: 'r', event: 'job-started', platform: 'p', scriptVersion: 'v', detail: '' });
    const b = makeAuditEntry({ seq: 1, clock: late, runId: 'r', event: 'job-started', platform: 'p', scriptVersion: 'v', detail: '' });
    expect(a.id).not.toBe(b.id);
  });
});

describe('retentionCutoff 留存期', () => {
  it('默认 90 天截止 = now - 90d', () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(90);
    expect(retentionCutoff(frozenClock)).toBe('2026-09-07T00:00:00.000Z');
  });

  it('自定义留存天数生效', () => {
    expect(retentionCutoff(frozenClock, 30)).toBe('2026-11-06T00:00:00.000Z');
  });
});
