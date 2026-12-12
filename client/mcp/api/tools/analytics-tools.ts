/**
 * 分析域 MCP 工具（3，v13.2）—— tools.ts 拆分产物
 *
 * 纯只读聚合，唯一实现在 services/sqlite/analytics.ts；形状适配收口
 * ipc/core/stats.core.ts（stats:* IPC 通道同源）。
 */
import type { McpTool, SqliteConn } from './shared';
import { s, registrar } from './shared';
import { listShape } from '../../../ipc/core/shape';
import { coreStatsFunnel, coreStatsTrend, coreStatsPlatform } from '../../../ipc/core/stats.core';

/** 注册分析域工具（v13.2）：getDb 保留签名兼容既有调用（SQL 已下沉 service，不再直接触达连接）。 */
export function registerAnalyticsTools(list: Map<string, McpTool>, _getDb?: () => SqliteConn): void {
  const reg = registrar(list);

  reg({
    def: {
      name: 'zhike_analytics_funnel',
      description: '获客漏斗分析：评论线索阶段分布（New→…→Imported/Discarded）、CRM 线索状态分布、评论→线索与线索→成交转化率',
      inputSchema: s('无参数'),
    },
    run() {
      // 业务语义（阶段/状态骨架 + 转化率口径）在 core/stats.core.ts → services/sqlite/analytics.ts
      return coreStatsFunnel();
    },
  });

  reg({
    def: {
      name: 'zhike_analytics_trend',
      description: '新增趋势：近 N 天（1~90，默认 7）按天聚合新增 CRM 线索与评论线索数',
      inputSchema: s('', { days: { type: 'number', description: '回看天数，默认 7，最大 90' } }),
    },
    run(args) {
      // 业务语义（days clamp + UTC 按天聚合补零）在 core/stats.core.ts → services/sqlite/analytics.ts
      const out = coreStatsTrend(args as Record<string, unknown>) as { days: number; series: Array<Record<string, unknown>> };
      return listShape(out.series, 'series', { days: out.days });
    },
  });

  reg({
    def: {
      name: 'zhike_analytics_platform',
      description: '平台分布：评论线索按平台聚合（总数/已导入数/平均意向分），按总数降序',
      inputSchema: s('无参数'),
    },
    run() {
      const rows = coreStatsPlatform() as Array<Record<string, unknown>>;
      return listShape(rows, 'platforms');
    },
  });
}
