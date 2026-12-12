/**
 * IPC Handler · 评论线索域（获客专题 v0.4）：commentLead:*。
 * 接口统一架构（2026-12-11）：handler 只做「通道绑定 + withChannelLog/guard 包装」，
 * 业务语义收口在 ipc/core/comment-leads.core.ts（MCP 工具层共用同一 core）。
 */
import { ipcMain } from 'electron';
import {
  COMMENT_LEAD_LIST, COMMENT_LEAD_GET, COMMENT_LEAD_UPSERT, COMMENT_LEAD_ADVANCE,
  COMMENT_LEAD_SET_QUALITY, COMMENT_LEAD_LINK_LEAD, COMMENT_LEAD_IMPORT_AS_LEAD,
  COMMENT_LEAD_REMOVE, COMMENT_LEAD_STATS,
  COMMENT_LEAD_WRITE, COMMENT_LEAD_UPDATE, COMMENT_LEAD_IMPORT_AUTO,
} from '../channel/comment-leads.channel';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import {
  coreCommentLeadList, coreCommentLeadGet, coreCommentLeadUpsert, coreCommentLeadAdvance,
  coreCommentLeadSetQuality, coreCommentLeadLinkLead, coreCommentLeadImportAsLead,
  coreCommentLeadRemove, coreCommentLeadStats,
  coreCommentLeadWriteFlat, coreCommentLeadPatch, coreCommentLeadImportAuto,
} from '../core/comment-leads.core';

export function registerCommentLeadsHandler(): void {
  /** 分页查询评论线索（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(COMMENT_LEAD_LIST, withChannelLog(COMMENT_LEAD_LIST, guard((_e, args) => coreCommentLeadList(args))));
  /** 按 id 取单条评论线索；不存在返回 null */
  ipcMain.handle(COMMENT_LEAD_GET, withChannelLog(COMMENT_LEAD_GET, guard((_e, args) => coreCommentLeadGet(args))));
  /** 批量写入/更新评论线索（采集落库入口，upsert 语义） */
  ipcMain.handle(COMMENT_LEAD_UPSERT, withChannelLog(COMMENT_LEAD_UPSERT, guard((_e, args) => coreCommentLeadUpsert(args))));
  /** 评论线索阶段推进（toStage 为目标阶段，logEntry 记轨迹留痕） */
  ipcMain.handle(COMMENT_LEAD_ADVANCE, withChannelLog(COMMENT_LEAD_ADVANCE, guard((_e, args) => coreCommentLeadAdvance(args))));
  /** T-AC-007 mark_lead：人工质检标记（quality 更新 + mark 轨迹留痕，duplicate 不可人工设置） */
  ipcMain.handle(COMMENT_LEAD_SET_QUALITY, withChannelLog(COMMENT_LEAD_SET_QUALITY, guard((_e, args) => coreCommentLeadSetQuality(args))));
  /** 关联已有正式线索（评论线索 → lead 的外链，便于溯源） */
  ipcMain.handle(COMMENT_LEAD_LINK_LEAD, withChannelLog(COMMENT_LEAD_LINK_LEAD, guard((_e, args) => coreCommentLeadLinkLead(args))));
  /** 原子导入为正式线索：评论线索状态置已导入 + 线索落库在同一事务，logEntry 留痕 */
  ipcMain.handle(COMMENT_LEAD_IMPORT_AS_LEAD, withChannelLog(COMMENT_LEAD_IMPORT_AS_LEAD, guard((_e, args) => coreCommentLeadImportAsLead(args))));
  /** 删除单条评论线索 */
  ipcMain.handle(COMMENT_LEAD_REMOVE, withChannelLog(COMMENT_LEAD_REMOVE, guard((_e, args) => coreCommentLeadRemove(args))));
  /** 评论线索汇总统计（各阶段/质量分布），执行台看板用 */
  ipcMain.handle(COMMENT_LEAD_STATS, withChannelLog(COMMENT_LEAD_STATS, guard(() => coreCommentLeadStats())));

  /* ---------- Agent 写通道（MCP zhike_write/update/import_comment_lead 同源） ---------- */
  /** WorkBuddy 分析写入评论线索（批量 ≤200，行级形状映射 + 溯源审计，语义同 coreCommentLeadWriteFlat） */
  ipcMain.handle(COMMENT_LEAD_WRITE, withChannelLog(COMMENT_LEAD_WRITE, guard((_e, args) => coreCommentLeadWriteFlat(args as Record<string, unknown>))));
  /** 局部更新评论线索（阶段/建议话术/跟进策略；不走状态机守卫） */
  ipcMain.handle(COMMENT_LEAD_UPDATE, withChannelLog(COMMENT_LEAD_UPDATE, guard((_e, args) => coreCommentLeadPatch(args as Record<string, unknown>))));
  /** 评论线索自动转 CRM 线索（已导入幂等 / 手机号挂靠 / 建档，语义同 commentLeadImportAuto） */
  ipcMain.handle(COMMENT_LEAD_IMPORT_AUTO, withChannelLog(COMMENT_LEAD_IMPORT_AUTO, guard((_e, args) => coreCommentLeadImportAuto(args as Record<string, unknown>))));
}
