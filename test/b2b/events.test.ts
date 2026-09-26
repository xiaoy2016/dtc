/**
 * WP-13：事件节流单测（T-13-003/004/015/016）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { shouldThrottleEvent, __resetEventThrottleForTests } from '../../electron/services/b2b/cruise-engine';
import type { B2bCruiseEvent } from '../../electron/shared/contract';

const ev = (over: Partial<B2bCruiseEvent> = {}): B2bCruiseEvent => ({
  phase: 'ai',
  level: 'info',
  message: '测试事件',
  ...over,
});

beforeEach(() => __resetEventThrottleForTests());

describe('事件节流', () => {
  it('同 phase+level 1s 内第二次被节流', () => {
    expect(shouldThrottleEvent(ev(), 1000)).toBe(false);
    expect(shouldThrottleEvent(ev(), 1500)).toBe(true);
  });

  it('不同 phase 不互相节流', () => {
    expect(shouldThrottleEvent(ev(), 1000)).toBe(false);
    expect(shouldThrottleEvent(ev({ phase: 'navigate' }), 1000)).toBe(false);
  });

  it('超过 1s 窗口放行', () => {
    expect(shouldThrottleEvent(ev(), 1000)).toBe(false);
    expect(shouldThrottleEvent(ev(), 2500)).toBe(false);
  });

  it('error 级别永不节流；done 通道永不节流', () => {
    expect(shouldThrottleEvent(ev({ level: 'error' }), 1000)).toBe(false);
    expect(shouldThrottleEvent(ev({ level: 'error' }), 1100)).toBe(false);
    expect(shouldThrottleEvent(ev({ phase: 'done' }), 1000)).toBe(false);
    expect(shouldThrottleEvent(ev({ phase: 'done' }), 1050)).toBe(false);
  });
});
