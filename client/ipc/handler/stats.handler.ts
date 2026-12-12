/**
 * IPC Handler · 统计分析域：stats:*（只读聚合 + 日报落盘）。
 * 业务语义唯一实现在 services/sqlite/analytics.ts / services/daily-report.ts，
 * 形状适配收口 ipc/core/stats.core.ts（MCP zhike_stats / zhike_analytics_* /
 * zhike_daily_report 共用）。
 */
import path from 'node:path';
import { app, ipcMain } from 'electron';
import {
  STATS_OVERVIEW, STATS_FUNNEL, STATS_TREND, STATS_PLATFORM, STATS_DAILY_REPORT,
} from '../channel/stats.channel';
import { guard, withTimeout } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { coreStatsOverview, coreStatsFunnel, coreStatsTrend, coreStatsPlatform, coreStatsDailyReport } from '../core/stats.core';

export function registerStatsHandler(): void {
  /** 线索域统计概览（线索按状态/分级、评论线索按阶段、近 7 日新增） */
  ipcMain.handle(STATS_OVERVIEW, withChannelLog(STATS_OVERVIEW, guard(() => coreStatsOverview())));
  /** 获客漏斗（阶段/状态分布 + 两级转化率） */
  ipcMain.handle(STATS_FUNNEL, withChannelLog(STATS_FUNNEL, guard(() => coreStatsFunnel())));
  /** 新增趋势（days clamp 1~90，缺省 7；按天聚合补零） */
  ipcMain.handle(STATS_TREND, withChannelLog(STATS_TREND, guard((_e, args) =>
    coreStatsTrend((args ?? {}) as Record<string, unknown>))));
  /** 平台分布（评论线索按平台聚合，总数降序） */
  ipcMain.handle(STATS_PLATFORM, withChannelLog(STATS_PLATFORM, guard(() => coreStatsPlatform())));
  /** 生成获客日报（Markdown 全文 + 落盘 userData/exports/reports/<日期>.md；聚合可能较久，超时 60s） */
  ipcMain.handle(STATS_DAILY_REPORT, withChannelLog(STATS_DAILY_REPORT, guard(withTimeout(60_000, (_e, args) =>
    coreStatsDailyReport((args ?? {}) as Record<string, unknown>, path.join(app.getPath('userData'), 'exports', 'reports'))))));
}
