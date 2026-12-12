/**
 * IPC 注册聚合入口 —— main.ts 唯一引用点（8 层架构 registry）。
 *
 * 通道细节分三层落地：channel/（常量）→ validator/（校验）→ handler/（装配），
 * exception/（收口）与 logger/（留痕）以包装器形式在 handler 内组合；
 * 编排型业务收口在 service/（当前仅 leads 的 FR-E9 网关）。
 * 注意：这里只编排注册，不放任何副作用（备份调度等在 main.ts 启动序列，
 * 见审查记录 B-4：重复注册会叠加定时器）。
 */
import { registerStoreHandler } from './handler/store.handler';
import { registerSystemHandler } from './handler/system.handler';
import { registerLeadsHandler } from './handler/leads.handler';
import { registerTicketsHandler } from './handler/tickets.handler';
import { registerContractsHandler } from './handler/contracts.handler';
import { registerActionTasksHandler } from './handler/action-tasks.handler';
import { registerCampaignsHandler } from './handler/campaigns.handler';
import { registerCommentLeadsHandler } from './handler/comment-leads.handler';
import { registerCollectHandler } from './handler/collect.handler';
import { registerLogHandler } from './handler/log.handler';
import { registerFlywheelHandler } from './handler/flywheel.handler';
import { registerScheduleHandler } from './handler/schedule.handler';
import { registerStatsHandler } from './handler/stats.handler';
import { registerExportHandler } from './handler/export.handler';

/**
 * 注册全部 IPC 通道；getMainWindow 用于系统域访问主窗引用（A-1 后随 closed 置空）。
 * schedulerRunNow：调度域 runNow 通道的调度器句柄注入（mcp/server/runtime 组装，main.ts 启动序列传入）。
 */
export function registerAllIpc(
  getMainWindow: () => import('electron').BrowserWindow | null,
  schedulerRunNow: (id: string) => unknown,
): void {
  registerStoreHandler();
  registerSystemHandler(getMainWindow);
  registerLeadsHandler();
  registerTicketsHandler();
  registerContractsHandler();
  registerActionTasksHandler();
  registerCampaignsHandler();
  registerCommentLeadsHandler();
  /* ---------- 采集执行台（只读 7 通道 + 触发/管理 10 通道；原服务域自注册，归位迁入） ---------- */
  registerCollectHandler();
  /* ---------- v2 全局运行日志（前端 bridge.log.* + 内部模块统一写盘；原服务域自注册，归位迁入） ---------- */
  registerLogHandler();
  /* ---------- 2026-12-11 接口契约补齐：飞轮 / 调度 / 统计分析 / 导出（MCP 工具面同源） ---------- */
  registerFlywheelHandler();
  registerScheduleHandler(schedulerRunNow);
  registerStatsHandler();
  registerExportHandler();
}
