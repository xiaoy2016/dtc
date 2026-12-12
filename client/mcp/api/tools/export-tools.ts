/**
 * 导出域 MCP 工具（2，v13.3/v14.1.2）—— tools.ts 拆分产物
 *
 * CSV/日报落盘到 exportDir（客户端 userData/exports；缺省 dbPath 同级 exports/）。
 * 业务语义收口 core/stats.core.ts → services/leads-csv.ts / services/daily-report.ts。
 */
import * as path from 'node:path';
import type { McpHttpDeps, McpTool, SqliteConn } from './shared';
import { s, registrar } from './shared';
import { coreExportLeadsCsv, coreStatsDailyReport } from '../../../ipc/core/stats.core';

/** 注册导出域工具（v13.3）：getDb 保留签名兼容既有调用。 */
export function registerExportTools(list: Map<string, McpTool>, _getDb: () => SqliteConn, deps: McpHttpDeps): void {
  const reg = registrar(list);

  reg({
    def: {
      name: 'zhike_export_leads_csv',
      description: '导出全部未合并 CRM 线索为 CSV（UTF-8，RFC 4180），返回文件路径与条数；本地 Agent 可直接读取该文件',
      inputSchema: s('', { outPath: '输出路径（可选；必须位于导出目录内，省略即 exportDir/leads-<时间戳>.csv）' }),
    },
    run(args) {
      // 业务语义（CSV 编码 + 落盘）在 core/stats.core.ts → services/leads-csv.ts（export:leadsCsv IPC 同源）
      const dir = deps.exportDir ?? path.join(path.dirname(deps.dbPath), 'exports');
      return coreExportLeadsCsv(args as Record<string, unknown>, dir);
    },
  });

  // 日报（v14.1.2）：聚合窗口数据 → Markdown 返回全文 + 落盘 exports/reports/YYYY-MM-DD.md
  reg({
    def: {
      name: 'zhike_daily_report',
      description: '生成获客日报（Markdown）：窗口内采集数/复核通过率/意向分级/平台分布/新增线索/成交；返回全文并落盘 exports/reports/<日期>.md',
      inputSchema: s('', { days: { type: 'number', description: '回看天数 1~30，默认 1（当天）' } }),
    },
    run(args) {
      // 业务语义（days clamp + 聚合 + 落盘）在 core/stats.core.ts → services/daily-report.ts（stats:dailyReport IPC 同源）
      const dir = path.join(deps.exportDir ?? path.dirname(deps.dbPath), 'reports');
      return coreStatsDailyReport(args as Record<string, unknown>, dir);
    },
  });
}
