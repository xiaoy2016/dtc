/**
 * 系统域 MCP 工具（stats / db_info / health / app_info）—— tools.ts 拆分产物
 */
import type { McpTool, RegisterCtx } from './shared';
import { s, registrar } from './shared';
import { coreStatsOverview } from '../../../ipc/core/stats.core';

/** 注册系统域工具（V11-T2）：统计概览 + 数据源诊断 + 健康探测 + 应用信息 */
export function registerSystemTools(list: Map<string, McpTool>, ctx: RegisterCtx): void {
  const { deps, openDb, startedAt } = ctx;
  const reg = registrar(list);

  /* ---------- 统计 ---------- */
  reg({
    def: {
      name: 'zhike_stats',
      description: '智客线索域统计概览：CRM 线索按状态/分级计数、评论线索按阶段计数、B2B 企业按状态计数、近 7 日新增',
      inputSchema: s('无参数'),
    },
    run() {
      // 业务语义（状态/分级/阶段聚合 + 近 7 日口径）在 core/stats.core.ts → services/sqlite/analytics.ts；
      // dbPath 为 MCP 诊断上下文（deps 注入），stats:overview IPC 通道不含该字段
      return { dbPath: deps.dbPath, ...coreStatsOverview() };
    },
  });

  /* ---------- 数据源信息 ---------- */
  reg({
    def: {
      name: 'zhike_db_info',
      description: '查看当前连接的 ops.db 路径与包含的数据表（诊断用）',
      inputSchema: s('无参数'),
    },
    run() {
      const d = openDb();
      const tables = (d
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
        .all() as { name: string }[]).map((r) => r.name);
      return {
        dbPath: deps.dbPath,
        exists: true,
        tables,
        hint: 'schema 详情见项目 skill references/schema.md',
      };
    },
  });

  /* ---------- 系统域（V11-T2） ---------- */
  reg({
    def: {
      name: 'zhike_health',
      description: '客户端内嵌 MCP 健康探测：运行时长 + 数据库可用性（指挥前置检查）',
      inputSchema: s('无参数'),
    },
    run() {
      let dbOk = true;
      try {
        openDb();
      } catch {
        dbOk = false;
      }
      return { ok: true, dbOk, uptimeMs: Date.now() - startedAt };
    },
  });

  reg({
    def: {
      name: 'zhike_app_info',
      description: '客户端应用信息：版本/平台/库路径（指挥前状态探测）',
      inputSchema: s('无参数'),
    },
    run() {
      return {
        name: 'zhike-dtc',
        version: deps.appInfo?.version ?? '0.0.0',
        platform: deps.appInfo?.platform ?? process.platform,
        arch: deps.appInfo?.arch ?? process.arch,
        electron: deps.appInfo?.electron ?? '',
        chrome: deps.appInfo?.chrome ?? '',
        dbPath: deps.dbPath,
        uptimeMs: Date.now() - startedAt,
      };
    },
  });
}
