/**
 * 线索 CSV 导出构建器（纯函数，v13.3-G5；2026-12-11 从 client/mcp/export-csv.ts 迁入 services）
 *
 * 职责：把 leads 查询行编码为 CSV 文本。零 IO —— 落盘由适配层
 * （MCP zhike_export_leads_csv / IPC export:leadsCsv）实现，双侧共用本模块保证导出口径一致。
 * CSV 遵循 RFC 4180：字段含引号/逗号/换行时双引号包裹并转义。
 */

/** 导出列（与 zhike_list_leads 返回字段对齐，顺序稳定便于表格工具解析） */
export const LEADS_CSV_COLUMNS = [
  'id', 'name', 'phone', 'source', 'grade', 'status', 'demand', 'budget',
  'initialScore', 'nextFollowUp', 'followUpCount', 'createdAt',
] as const;

/** RFC 4180 字段编码：引号 → 双引号转义；含 [",\r\n] 时整体加引号 */
export function csvField(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** 单条线索行 → CSV 行 */
function leadRow(r: Record<string, unknown>): string {
  const get = (k: string) => r[k];
  return [
    get('id'), get('name'), get('phone'), get('source'), get('grade'), get('status'),
    get('demand'), get('budget'), get('initial_score'), get('next_follow_up'),
    get('follow_up_count'), get('created_at'),
  ].map(csvField).join(',');
}

/** 连接句柄结构类型（better-sqlite3 与 node:sqlite 的公共子集） */
interface SqliteLike {
  prepare(sql: string): { get(...p: any[]): any; all(...p: any[]): any[] };
}

/**
 * 线索行集 → 完整 CSV 文本（含表头，\r\n 行尾，BOM 不加——调用方按需写入）。
 * 仅导出未合并线索（merged_into 为空），与 zhike_list_leads 口径一致。
 */
export function buildLeadsCsv(d: SqliteLike, max = 5000): { csv: string; count: number } {
  const rows = d.prepare(
    `SELECT id, name, phone, source, grade, status, demand, budget,
       initial_score, next_follow_up, follow_up_count, created_at
     FROM leads WHERE merged_into IS NULL OR merged_into = ''
     ORDER BY created_at DESC LIMIT ?`,
  ).all(max) as Record<string, unknown>[];
  const header = LEADS_CSV_COLUMNS.map(csvField).join(',');
  const csv = [header, ...rows.map(leadRow)].join('\r\n') + '\r\n';
  return { csv, count: rows.length };
}
