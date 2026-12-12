/**
 * IPC core · 统计分析 / 导出域 —— 唯一实现入口（services/sqlite/analytics.ts +
 * services/daily-report.ts + services/leads-csv.ts 的形状适配）。
 * stats:* / export:leadsCsv 通道与 MCP zhike_stats / zhike_analytics_* /
 * zhike_daily_report / zhike_export_leads_csv 工具共用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { statsOverview, funnel, trend, platformDist } from '../../services/sqlite/analytics';
import { buildDailyReport, collectDailyReportData } from '../../services/daily-report';
import { buildLeadsCsv } from '../../services/leads-csv';
import { getDb } from '../../services/sqlite/connection';
import { AppError, ERR } from '../../shared/error/errors';

/** 统计概览（v20 清理：B2B 浏览域已删，保留字段兼容下游消费方，恒为空） */
export function coreStatsOverview(): Record<string, unknown> {
  return { ...statsOverview(), b2bCompanies: { total: 0, byStatus: {} } };
}

export function coreStatsFunnel() {
  return funnel();
}

export function coreStatsTrend(a: Record<string, unknown>) {
  return trend(a.days);
}

export function coreStatsPlatform() {
  return platformDist();
}

/**
 * 生成获客日报（Markdown 全文 + 落盘 <dir>/<dateKey>.md，同日重生成覆盖）。
 * dir：导出根目录（MCP 传 deps.exportDir 兜底 dbPath 同级；IPC 传 userData/exports）。
 */
export function coreStatsDailyReport(a: Record<string, unknown>, dir: string): { file: string; dateKey: string; days: number; markdown: string } {
  const days = Math.max(1, Math.min(30, Math.round(Number(a.days) || 1)));
  const data = collectDailyReportData(getDb(), days, Date.now());
  const md = buildDailyReport(data);
  fs.mkdirSync(dir, { recursive: true });
  // 同日重生成覆盖（当天口径幂等，文件名即日期键）
  const file = path.join(dir, `${data.dateKey}.md`);
  fs.writeFileSync(file, md, 'utf8');
  return { file, dateKey: data.dateKey, days, markdown: md };
}

/**
 * 导出全部未合并 CRM 线索为 CSV（UTF-8 BOM，RFC 4180），返回文件路径与条数。
 * dir：导出根目录；outPath 可覆盖输出路径——仅允许落在 dir 内（防渲染层/MCP 侧任意路径写，
 * 与 facade.datasetExport 的 outPath 白名单同口径），省略即默认写入该目录。
 */
export function coreExportLeadsCsv(a: Record<string, unknown>, dir: string): { file: string; count: number; bytes: number } {
  const { csv, count } = buildLeadsCsv(getDb());
  const root = path.resolve(dir);
  const outPath = typeof a.outPath === 'string' && a.outPath ? path.resolve(a.outPath) : undefined;
  if (outPath && outPath !== root && !outPath.startsWith(root + path.sep)) {
    throw new AppError(ERR.IPC_INVALID_ARG, `outPath 必须位于导出目录 ${root} 内（省略 outPath 即默认写入该目录）`);
  }
  fs.mkdirSync(root, { recursive: true });
  const file = outPath || path.join(root, `leads-${Date.now()}.csv`);
  fs.writeFileSync(file, '\ufeff' + csv, 'utf8'); // BOM：Excel 直开中文不乱码
  return { file, count, bytes: fs.statSync(file).size };
}
