/**
 * IPC 通道常量 · 统计分析域：stats:*。
 * 统计概览 / 漏斗 / 趋势 / 平台分布 / 日报（MCP zhike_stats / zhike_analytics_* /
 * zhike_daily_report 同源）。只读聚合唯一实现在 services/sqlite/analytics.ts
 * 与 services/daily-report.ts。
 * 单一来源：preload.ts 与 handler/stats.handler.ts 均引用本文件，禁止散落字符串。
 */
export const STATS_OVERVIEW = 'stats:overview';
export const STATS_FUNNEL = 'stats:funnel';
export const STATS_TREND = 'stats:trend';
export const STATS_PLATFORM = 'stats:platform';
export const STATS_DAILY_REPORT = 'stats:dailyReport';
