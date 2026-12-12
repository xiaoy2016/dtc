/**
 * MCP · 工具接口面（client/mcp 双层拆分：api 工具面 / server 服务器）。
 *
 * 拆分结构（原 client/mcp/tools.ts 单入口按域拆至 tools/ 目录）：
 *   tools/shared.ts            公共类型（SqliteConn/McpTool/McpHttpDeps）+ 枚举 + s()/requireStr/need helper
 *   tools/row-maps.ts          服务层行 → MCP 历史输出形状（mapLeadRow / mapCommentLeadRow）
 *   tools/system-tools.ts      zhike_stats / db_info / health / app_info（4）
 *   tools/lead-tools.ts        CRM 线索域（6）
 *   tools/comment-lead-tools.ts 评论线索域（4）
 *   tools/analytics-tools.ts   分析域（3，v13.2）
 *   tools/export-tools.ts      导出域（2，v13.3）
 *   tools/schedule-tools.ts    调度域（4，v14.0）
 *   tools/collect-tools.ts     采集域（15，B3）
 *   tools/flywheel-tools.ts    飞轮/意图域（10，v17.8/v18.1/v22）
 *
 * 接口统一架构不变：MCP（HTTP）/ CLI（bridge stdio）/ IPC 三种接口共用唯一业务实现——
 *   - 业务语义（校验 → service → 结果）全部收口在 client/ipc/core/*.core.ts
 *     与 services/sqlite（唯一数据层）；
 *   - 各域文件只做「MCP 形状适配」：schema 定义、入参形状映射（平铺 ↔ 包装）、
 *     输出形状映射（snake_case 兼容字段）、listShape 契约包装 → 调 core；
 *   - 与 IPC 通道的逐一对应关系见 client/ipc/contract/interface-contract.ts（parity 测试锁定）。
 *
 * 本文件只提供注册表（createTools/registerDomainTools），不感知 HTTP 传输与 JSON-RPC 协议
 * （那两层在 ../server/：http.ts 传输 / jsonrpc.ts 协议 / index.ts 组装 / runtime.ts Electron 装配）。
 */
import fs from 'node:fs';
import { getDb as getSharedDb } from '../../services/sqlite/connection';
import type { McpHttpDeps, McpTool, SqliteConn } from './tools/shared';
import { registerSystemTools } from './tools/system-tools';
import { registerLeadTools } from './tools/lead-tools';
import { registerCommentLeadTools } from './tools/comment-lead-tools';
import { registerScheduleTools } from './tools/schedule-tools';
import { registerCollectTools } from './tools/collect-tools';
import { registerFlywheelTools } from './tools/flywheel-tools';

// 公共类型与独立域注册器转出口（jsonrpc/index 层从本文件 import）
export type { SqliteConn, McpToolDef, McpTool, McpHttpDeps } from './tools/shared';
export { registerAnalyticsTools } from './tools/analytics-tools';
export { registerExportTools } from './tools/export-tools';

/* ------------------------------ 工具注册表 ------------------------------ */

export function createTools(deps: McpHttpDeps): { tools: Map<string, McpTool>; startedAt: number; openDb: () => SqliteConn } {
  const startedAt = Date.now();

  function openDb(): SqliteConn {
    if (!fs.existsSync(deps.dbPath)) {
      throw new Error(`ops.db 不存在：${deps.dbPath}（请确认客户端数据目录）`);
    }
    // 2026-12-11：统一复用 db 层 better-sqlite3 单例连接（见 tools/shared.ts 修复注记），
    // 不再自开 node:sqlite 连接——双驱动并存曾导致 WAL 已提交写入偶发不可见。
    return getSharedDb();
  }

  const list = new Map<string, McpTool>();
  registerSystemTools(list, { deps, openDb, startedAt });
  registerLeadTools(list);
  registerCommentLeadTools(list);

  return { tools: list, startedAt, openDb };
}

/** 注册域工具（调度 / 采集 / 飞轮）：deps 注入则注册，缺省跳过。 */
export function registerDomainTools(
  list: Map<string, McpTool>,
  deps: McpHttpDeps,
): void {
  registerScheduleTools(list, deps);
  registerCollectTools(list, deps);
  registerFlywheelTools(list);
}
