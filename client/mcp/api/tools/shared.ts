/**
 * MCP 工具面公共契约 —— tools.ts 拆分产物
 *
 * 原单文件（921 行）按域拆分为 tools/ 目录：本文件承载所有域工具文件共用的
 * 类型、枚举与形状 helper；各域文件只 import 这里 + 自己的 core，互不依赖。
 * 对外入口仍是 client/mcp/api/index.ts（薄转发，外部 import 路径不变）。
 */

/**
 * 连接句柄结构类型：better-sqlite3 与 node:sqlite 的公共子集。
 * 2026-12-11 修复：工具面此前自开 node:sqlite 连接，与 db 层的
 * better-sqlite3 单例（WAL）双驱动并存，实测出现「已提交写入对另一连接不可见」的
 * 偶发回填丢失（飞轮联动 flaky）。现统一复用 db 层单例连接（getSharedDb），
 * 类型降为结构子集，测试注入的 node:sqlite 连接仍兼容。
 */
export type SqliteConn = {
  prepare(sql: string): { get(...p: any[]): any; all(...p: any[]): any[]; run(...p: any[]): any };
  exec(sql: string): void;
};

/* ------------------------------ 类型 ------------------------------ */

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpTool {
  def: McpToolDef;
  run(args: Record<string, unknown>): unknown;
}

export interface McpHttpDeps {
  /** ops.db 路径（客户端传入 app.getPath('userData')/ops.db；测试传 fixture） */
  dbPath: string;
  /** 应用信息注入（客户端传 electron app 实际值；测试可省略） */
  appInfo?: { version?: string; platform?: string; arch?: string; electron?: string; chrome?: string };
  /** 调度域依赖（v14.0 注入 scheduler 服务：list/set/toggle/run_now） */
  scheduler?: Record<string, (...args: unknown[]) => unknown>;
  /** 采集域依赖（B3 注入 collect facade：本地 Chrome 扩展通道 + 通用采集引擎） */
  collect?: Record<string, (...args: unknown[]) => unknown>;
  /** 导出目录（v13.3 注入 userData/exports；缺省 dbPath 同级 exports/） */
  exportDir?: string;
}

/** 域注册上下文：createTools 组装时传入（system 域需要 dbPath/openDb/startedAt） */
export interface RegisterCtx {
  deps: McpHttpDeps;
  openDb: () => SqliteConn;
  startedAt: number;
}

/* ------------------------------ 枚举（schema 用） ------------------------------ */

export const LEAD_STATUS = ['Following', 'Valid', 'Invalid', 'Appointed', 'Converted'];
export const LEAD_GRADE = ['A', 'B', 'C'];
export const COMMENT_STAGE = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];

/* ------------------------------ helper ------------------------------ */

export function requireStr(args: Record<string, unknown>, name: string): string {
  const v = args?.[name];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`缺少必填参数 ${name}`);
  return v.trim();
}

/** inputSchema 形状 helper：字符串值转 {type:'string',description}，对象值原样收（原 createTools/register* 内联 s() 收口） */
export const s = (
  desc: string,
  props: Record<string, unknown> = {},
  required: string[] = [],
): McpToolDef['inputSchema'] => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: 'string', description: v } : v]),
  ),
  ...(required.length ? { required } : {}),
});

/** 域未注入时的统一报错（调度/采集域 run 内引用） */
export const need = (domain: string): never => {
  throw new Error(`${domain} 服务不可用（客户端域未注入）`);
};

/** 注册器构造（各域文件 reg = registrar(list)） */
export function registrar(list: Map<string, McpTool>) {
  return (t: McpTool) => list.set(t.def.name, t);
}
