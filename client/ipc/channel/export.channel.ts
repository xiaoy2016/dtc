/**
 * IPC 通道常量 · 导出域：export:*。
 * 线索 CSV 导出（MCP zhike_export_leads_csv 同源；唯一实现在 services/leads-csv.ts）。
 * 单一来源：preload.ts 与 handler/export.handler.ts 均引用本文件，禁止散落字符串。
 */
export const EXPORT_LEADS_CSV = 'export:leadsCsv';
