/**
 * 拟人节奏控制器单测（T-AC-003 · ADR-0023）
 *
 * 注入固定 rng 实现确定性断言：分布落范围 / 偏态中位数区间 / 回滚概率触发 /
 * 会话时长取定与到点判定 / 冷却登记·拒绝·剩余·过期·持久化 / 状态组装；
 * 组合用例（miningRun rejection 路径）验证「日上限与节奏层叠加不冲突」。
 * cruise-recovery / 注入 / 迁移框架用例与本文件无关（任务约束：不许动）。
 */
import '../b2b/helpers/mock-electron'; // 必须首行：electron app.getPath('userData') → 每文件独立临时目录
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RHYTHM,
  buildRhythmStatus,
  checkCooldown,
  createRhythm,
  endRhythmSession,
  logNormalStay,
  planRhythmSession,
  sessionExpired,
  uniform,
} from '../../client/services/mining/rhythm';

/** 固定序列 rng 桩：按序吐值，耗尽后重复最后一个值（确定性断言用） */
function stubRng(...values: number[]) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

const userData = () => app.getPath('userData');

describe('拟人节奏分布（rng 注入）', () => {
  it('uniform 落 [min,max] 且端点可控（rng=0 → min；rng→1 → max）', () => {
    expect(uniform(stubRng(0), 2000, 8000)).toBe(2000);
    expect(uniform(stubRng(0.999999), 2000, 8000)).toBeLessThan(8000);
    expect(uniform(stubRng(0.999999), 2000, 8000)).toBeGreaterThan(7999);
    for (let i = 0; i < 500; i++) {
      const v = uniform(Math.random, 2000, 8000);
      expect(v).toBeGreaterThanOrEqual(2000);
      expect(v).toBeLessThanOrEqual(8000);
    }
  });

  it('详情页停留（对数正态偏态）：钳制 [8s,45s] + 中位数区间 12~20s + 均值>中位数（右偏形态）', () => {
    const { minMs, maxMs, medianMs } = DEFAULT_RHYTHM.detailStay;
    const samples: number[] = [];
    for (let i = 0; i < 4000; i++) {
      const v = logNormalStay(Math.random, minMs, maxMs, medianMs);
      expect(v).toBeGreaterThanOrEqual(minMs);
      expect(v).toBeLessThanOrEqual(maxMs);
      samples.push(v);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const median = (sorted[1999] + sorted[2000]) / 2;
    expect(median).toBeGreaterThan(12_000);
    expect(median).toBeLessThan(20_000);
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    expect(mean).toBeGreaterThan(median); // 对数正态右偏：均值 > 中位数（区别于均匀分布）
  });

  it('决策组全部落参数范围：列表/详情停留、滚动步长与停顿、导航间隔、验证码恢复放慢', () => {
    const rhythm = createRhythm();
    const p = DEFAULT_RHYTHM;
    for (let i = 0; i < 300; i++) {
      const listStay = rhythm.listStayMs();
      expect(listStay).toBeGreaterThanOrEqual(p.listStay.minMs);
      expect(listStay).toBeLessThanOrEqual(p.listStay.maxMs);

      const detailStay = rhythm.detailStayMs();
      expect(detailStay).toBeGreaterThanOrEqual(p.detailStay.minMs);
      expect(detailStay).toBeLessThanOrEqual(p.detailStay.maxMs);

      const step = rhythm.scrollStep();
      expect(step.stepPx).toBeGreaterThanOrEqual(p.scroll.stepMinPx);
      expect(step.stepPx).toBeLessThanOrEqual(p.scroll.stepMaxPx);
      expect(step.pauseMs).toBeGreaterThanOrEqual(p.scroll.intervalMinMs);
      expect(step.pauseMs).toBeLessThanOrEqual(p.scroll.intervalMaxMs);

      const gap = rhythm.navigateGapMs();
      expect(gap).toBeGreaterThanOrEqual(p.navigateGap.minMs);
      expect(gap).toBeLessThanOrEqual(p.navigateGap.maxMs);

      const calm = rhythm.resumeCalmMs();
      expect(calm).toBeGreaterThanOrEqual(p.resumeCalm.minMs);
      expect(calm).toBeLessThanOrEqual(p.resumeCalm.maxMs);
    }
  });
});

describe('回滚概率（绑定 rng 的决策组）', () => {
  it('rng 序列命中（0.05）→ back=true，幅度 150~350px、停顿 400~900ms 落范围', () => {
    const rhythm = createRhythm(DEFAULT_RHYTHM, stubRng(0.05, 0.25, 0.5));
    const back = rhythm.scrollBack();
    expect(back.back).toBe(true);
    expect(back.px).toBeGreaterThanOrEqual(DEFAULT_RHYTHM.scrollBack.minPx);
    expect(back.px).toBeLessThanOrEqual(DEFAULT_RHYTHM.scrollBack.maxPx);
    expect(back.pauseMs).toBeGreaterThanOrEqual(DEFAULT_RHYTHM.scrollBack.pauseMinMs);
    expect(back.pauseMs).toBeLessThanOrEqual(DEFAULT_RHYTHM.scrollBack.pauseMaxMs);
  });

  it('rng 序列未命中（0.95 / 边界 0.1）→ back=false 且 px/pauseMs 为 0（不消耗后续随机值）', () => {
    expect(createRhythm(DEFAULT_RHYTHM, stubRng(0.95)).scrollBack()).toEqual({ back: false, px: 0, pauseMs: 0 });
    // 概率边界：rng() >= probability 即不触发（~10% 触发面）
    expect(createRhythm(DEFAULT_RHYTHM, stubRng(0.1)).scrollBack().back).toBe(false);
    expect(createRhythm(DEFAULT_RHYTHM, stubRng(0.0999)).scrollBack().back).toBe(true);
  });
});

describe('单会话时长与冷却（T-AC-003）', () => {
  it('planRhythmSession 启动取定值落 25~40min / 10~20min 区间（rng 注入可取端点）且整批恒定', () => {
    const now = 1_000_000;
    // rng=0.5 → sessionMs 取区间中点 32.5min，cooldownMs 取中点 15min
    const plan = planRhythmSession(now, DEFAULT_RHYTHM, stubRng(0.5, 0.5));
    expect(plan.sessionMs).toBe(1_950_000);
    expect(plan.cooldownMs).toBe(900_000);
    expect(plan.sessionDeadline).toBe(now + 1_950_000);
    // 到点判定：截止前未到期，截止即到期（页面边界优雅收尾依据）
    expect(sessionExpired(plan, plan.sessionDeadline - 1)).toBe(false);
    expect(sessionExpired(plan, plan.sessionDeadline)).toBe(true);
    // 真实 rng：取定值必落区间
    for (let i = 0; i < 200; i++) {
      const p = planRhythmSession(Date.now());
      expect(p.sessionMs).toBeGreaterThanOrEqual(DEFAULT_RHYTHM.session.minMs);
      expect(p.sessionMs).toBeLessThanOrEqual(DEFAULT_RHYTHM.session.maxMs);
      expect(p.cooldownMs).toBeGreaterThanOrEqual(DEFAULT_RHYTHM.cooldown.minMs);
      expect(p.cooldownMs).toBeLessThanOrEqual(DEFAULT_RHYTHM.cooldown.maxMs);
    }
  });

  it('冷却读盘：预置 mining-rhythm.json（重启模拟）后 checkCooldown 命中并报剩余时间', () => {
    const until = Date.now() + 5 * 60_000;
    fs.writeFileSync(
      path.join(userData(), 'mining-rhythm.json'),
      JSON.stringify({ cooldowns: { acc_seed_read: until } }, null, 2),
      'utf-8'
    );
    const cd = checkCooldown(['acc_seed_read']);
    expect(cd.blocked).toBe(true);
    expect(cd.cooldownUntil).toBe(until);
    expect(cd.remainingMs).toBeGreaterThan(4.5 * 60_000);
    expect(cd.remainingMs).toBeLessThanOrEqual(5 * 60_000);
    // 无关账号不受牵连
    expect(checkCooldown(['acc_seed_other']).blocked).toBe(false);
  });

  it('会话收尾登记冷却 → 同账号拒绝且剩余时间正确 → 过期解除 + mining-rhythm.json 落盘', () => {
    const now = Date.now();
    const plan = planRhythmSession(now, DEFAULT_RHYTHM, stubRng(0, 0.999999));
    // rng=0 → sessionMs 取下限；rng≈1 → cooldownMs 取上限 ~20min
    expect(plan.cooldownMs).toBeGreaterThanOrEqual(DEFAULT_RHYTHM.cooldown.maxMs - 1000);
    const until = endRhythmSession(plan, ['acc_cool_case'], now);
    expect(until).toBeGreaterThan(now + 9 * 60_000);

    // 冷却期内：拒绝 + 剩余时间（到点前 miningRun 直接拒绝的依据）
    const mid = checkCooldown(['acc_cool_case'], now + 60_000);
    expect(mid.blocked).toBe(true);
    expect(mid.cooldownUntil).toBe(until);
    expect(Math.round(mid.remainingMs / 60000)).toBe(
      Math.round((until - now - 60_000) / 60000)
    );

    // 落盘持久化（重启不绕过）
    const raw = JSON.parse(
      fs.readFileSync(path.join(userData(), 'mining-rhythm.json'), 'utf-8') as string
    ) as { cooldowns: Record<string, number> };
    expect(raw.cooldowns['acc_cool_case']).toBe(until);

    // 过期解除
    expect(checkCooldown(['acc_cool_case'], until + 1).blocked).toBe(false);
  });

  it('纯公域批次（无账号）收尾不登记冷却；buildRhythmStatus 组装会话取定/冷却截止/今日已浏览数/参数快照', () => {
    const now = Date.now();
    const plan = planRhythmSession(now, DEFAULT_RHYTHM, stubRng(0.5, 0.5));
    const until = endRhythmSession(plan, [], now); // accountIds 为空 → 不登记
    expect(checkCooldown(['acc_public_none']).cooldownUntil).toBe(0);

    // 组装：无会话（空闲）→ 全 0 + 参数快照
    const idle = buildRhythmStatus({
      plan: null,
      accountIds: [],
      detailsToday: 0,
      dailyDetailCap: 0,
      now,
    });
    expect(idle).toEqual({
      sessionMs: 0,
      sessionDeadline: 0,
      cooldownMs: 0,
      cooldownUntil: 0,
      detailsToday: 0,
      dailyDetailCap: 0,
      params: DEFAULT_RHYTHM,
    });

    // 组装：会话中 + 冷却生效 + 今日计数桥接
    const active = buildRhythmStatus({
      plan,
      accountIds: ['acc_status_case'],
      detailsToday: 7,
      dailyDetailCap: 120,
      now,
    });
    expect(active.sessionMs).toBe(plan.sessionMs);
    expect(active.sessionDeadline).toBe(plan.sessionDeadline);
    expect(active.cooldownMs).toBe(plan.cooldownMs);
    expect(active.cooldownUntil).toBe(0); // acc_status_case 未登记冷却
    expect(active.detailsToday).toBe(7);
    expect(active.dailyDetailCap).toBe(120);
    expect(active.params).toBe(DEFAULT_RHYTHM);
    expect(until).toBeGreaterThan(0);
  });
});

describe('节奏层与既有保护叠加（miningRun rejection 路径）', () => {
  const today = new Date().toISOString().slice(0, 10);

  it('日上限仍生效：detailsToday≥120 时拒绝，且此时无冷却干扰（节奏层不替换既有保护）', async () => {
    // 预置今日详情页计数 121（本文件首次 loadState 读盘即命中）
    fs.writeFileSync(
      path.join(userData(), 'mining-state.json'),
      JSON.stringify({ date: today, sentToday: 0, pending: [], detailsToday: 121 }),
      'utf-8'
    );
    const { miningRun } = await import('../../client/services/mining/index');
    // 非手动模式（未全带 drill）→ 日上限检查适用
    await expect(
      miningRun({ targets: [{ platform: 'TikTok', keyword: '装修', accountId: 'acc_cap_case' }] })
    ).rejects.toThrow(/每日浏览详情页上限/);
  });

  it('节奏冷却独立拒绝：即便日上限已触顶，冷却检查仍先行并报剩余时间（叠加正交）', async () => {
    const plan = planRhythmSession(Date.now(), DEFAULT_RHYTHM, stubRng(0.5, 0.5));
    endRhythmSession(plan, ['acc_comp_case'], Date.now());
    const { miningRun } = await import('../../client/services/mining/index');
    await expect(
      miningRun({ targets: [{ platform: 'TikTok', keyword: '家居', accountId: 'acc_comp_case' }] })
    ).rejects.toThrow(/冷却未到（剩余约/);
  });
});
