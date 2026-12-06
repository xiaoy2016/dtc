/**
 * 日报生成回归测试（v14.1.4）
 *
 * 锁定：buildDailyReport 纯函数渲染口径（空数据/分级/通过率/链路行）、
 * localMidnight/localDateKey 本地时区边界、collectDailyReportData SQL 聚合（fixture 库）。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

import {
  buildDailyReport, collectDailyReportData, localMidnight, localDateKey,
  type DailyReportData,
} from '../../client/services/mcp-http/report';

describe('localMidnight / localDateKey · 本地时区边界', () => {
  it('midnight 归零到本地 00:00；dateKey 与本地年月日一致', () => {
    const ms = new Date(2026, 11, 6, 15, 30, 45, 500).getTime(); // 本地 2026-12-06 15:30
    const m = localMidnight(ms);
    const d = new Date(m);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getDate()).toBe(6);
    expect(localDateKey(ms)).toBe('2026-12-06');
  });

  it('窗口起点：days=3 → 今天 -(3-1) 天的本地 00:00', () => {
    const now = new Date(2026, 11, 6, 23, 0).getTime();
    const start = new Date(localMidnight(now) - 2 * 86_400_000);
    expect(`${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}`).toBe('2026-12-4');
  });
});

describe('buildDailyReport · 纯函数渲染', () => {
  const base: DailyReportData = {
    dateKey: '2026-12-06',
    days: 1,
    captured: { total: 10, approved: 6, approvalRate: 0.6 },
    leads: { newCount: 4, converted: 1 },
    byPlatform: [{ platform: 'PublicDouyin', total: 7 }, { platform: 'PublicXhs', total: 3 }],
    byGrade: { high: 3, medium: 4, low: 2, irrelevant: 1 },
  };

  it('标题/窗口说明/各指标行齐全', () => {
    const md = buildDailyReport(base);
    expect(md).toContain('# 智客日报 · 2026-12-06');
    expect(md).toContain('近 1 天');
    expect(md).toContain('捕获评论：10 条');
    expect(md).toContain('通过率 60%');
    expect(md).toContain('高 3 / 中 4 / 低 2 / 无关 1');
    expect(md).toContain('PublicDouyin 7、PublicXhs 3');
    expect(md).toContain('新增线索：4 条');
    expect(md).toContain('窗口内成交：1 笔');
    expect(md).toContain('捕获 10 → 通过 6 → 新增线索 4 → 成交 1');
  });

  it('空数据：全 0 可对账 + 平台分布显示"无" + 链路行提示', () => {
    const empty: DailyReportData = {
      dateKey: '2026-12-06', days: 1,
      captured: { total: 0, approved: 0, approvalRate: 0 },
      leads: { newCount: 0, converted: 0 },
      byPlatform: [],
      byGrade: { high: 0, medium: 0, low: 0, irrelevant: 0 },
    };
    const md = buildDailyReport(empty);
    expect(md).toContain('捕获评论：0 条');
    expect(md).toContain('通过率 0%');
    expect(md).toContain('平台分布：无');
    expect(md).toContain('窗口内无采集数据');
  });

  it('days=30 窗口说明正确', () => {
    const md = buildDailyReport({ ...base, days: 30 });
    expect(md).toContain('近 30 天');
  });
});

describe('collectDailyReportData · SQL 聚合（fixture 库）', () => {
  let dbPath: string;

  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhike-report-'));
    dbPath = path.join(dir, 'ops.db');
    const d = new DatabaseSync(dbPath);
    d.exec(`
      CREATE TABLE comment_capture (
        id TEXT PRIMARY KEY, platform TEXT NOT NULL, captured_at TEXT NOT NULL,
        grade TEXT NOT NULL DEFAULT 'irrelevant', review_status TEXT NOT NULL DEFAULT 'pending'
      );
      CREATE TABLE leads (
        id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'Valid', merged_into TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
    `);
    const now = Date.now();
    const ins = d.prepare('INSERT INTO comment_capture (id, platform, captured_at, grade, review_status) VALUES (?, ?, ?, ?, ?)');
    // 窗口内：抖音 3（2 approved；高1 中1 低1）+ 小红书 1（approved；高）
    ins.run('c1', 'PublicDouyin', new Date(now - 3600_000).toISOString(), 'high', 'approved');
    ins.run('c2', 'PublicDouyin', new Date(now - 7200_000).toISOString(), 'medium', 'approved');
    ins.run('c3', 'PublicDouyin', new Date(now - 10800_000).toISOString(), 'low', 'pending');
    ins.run('c4', 'PublicXhs', new Date(now - 14400_000).toISOString(), 'high', 'approved');
    // 窗口外（3 天前）
    ins.run('c5', 'PublicDouyin', new Date(now - 5 * 86_400_000).toISOString(), 'high', 'approved');
    const li = d.prepare('INSERT INTO leads (id, status, merged_into, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
    li.run('l1', 'Following', null, new Date(now - 3600_000).toISOString(), new Date(now - 3600_000).toISOString());
    li.run('l2', 'Converted', null, new Date(now - 7200_000).toISOString(), new Date(now - 1800_000).toISOString());
    li.run('l3', 'Converted', null, new Date(now - 10 * 86_400_000).toISOString(), new Date(now - 10 * 86_400_000).toISOString()); // 窗口外
    li.run('l4', 'Following', 'l1', new Date(now - 3600_000).toISOString(), new Date(now - 3600_000).toISOString()); // 已合并不计
    d.close();
  });

  it('窗口聚合：采集计数/通过率/分级/平台/线索/成交全部对上', () => {
    const data = collectDailyReportData(new DatabaseSync(dbPath), 1, Date.now());
    expect(data.dateKey).toBe(localDateKey(Date.now()));
    expect(data.captured.total).toBe(4);
    expect(data.captured.approved).toBe(3);
    expect(data.captured.approvalRate).toBeCloseTo(0.75, 5);
    expect(data.byGrade).toEqual({ high: 2, medium: 1, low: 1, irrelevant: 0 });
    expect(data.byPlatform[0]).toEqual({ platform: 'PublicDouyin', total: 3 });
    expect(data.leads.newCount).toBe(2); // l1 + l2（l3 窗口外、l4 已合并）
    expect(data.leads.converted).toBe(1); // l2（l3 窗口外）
  });

  it('多天窗口包含更早数据（10 天前的窗口外数据仍不计）', () => {
    const data = collectDailyReportData(new DatabaseSync(dbPath), 7, Date.now());
    expect(data.captured.total).toBe(5); // c1~c5（c5 在 5 天前，窗口内）
    expect(data.leads.newCount).toBe(2); // l1 + l2（l3 在 10 天前，7 天窗口外）
  });
});
