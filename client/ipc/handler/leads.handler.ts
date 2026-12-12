/**
 * IPC Handler · 线索域：lead:*（线索 CRUD / 去重 / 合并 / 质检 / 转合同）。
 * 接口统一架构（2026-12-11）：handler 只做「通道绑定 + withChannelLog/guard 包装」，
 * 业务语义（校验 → service → 结果）全部收口在 ipc/core/leads.core.ts——
 * MCP 工具层（client/mcp/api/index.ts）与 IPC 共用同一 core，不再有两份实现。
 */
import { ipcMain } from 'electron';
import {
  LEAD_LIST, LEAD_GET, LEAD_UPSERT, LEAD_BATCH_INSERT, LEAD_DUPE_LIST, LEAD_DUPE_RESOLVE,
  LEAD_MERGE, LEAD_UNDO_MERGE, LEAD_UPDATE, LEAD_REVIEW_QUALITY, LEAD_REMOVE,
  LEAD_CONVERT_TO_CONTRACT, LEAD_CLEAR, LEAD_COUNT,
  LEAD_CREATE, LEAD_DETAIL, LEAD_ADD_FOLLOWUP, LEAD_UPDATE_STRATEGY_STEP,
} from '../channel/leads.channel';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import {
  coreLeadList, coreLeadGet, coreLeadUpsert, coreLeadBatchInsert, coreLeadDupeList,
  coreLeadDupeResolve, coreLeadMerge, coreLeadUndoMerge, coreLeadUpdate,
  coreLeadReviewQuality, coreLeadRemove, coreLeadConvertToContract, coreLeadClear, coreLeadCount,
  coreLeadCreate, coreLeadDetail, coreLeadAddFollowup, coreLeadStrategyStepUpdate,
} from '../core/leads.core';

export function registerLeadsHandler(): void {
  /** 分页查询线索（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(LEAD_LIST, withChannelLog(LEAD_LIST, guard((_e, args) => coreLeadList(args))));
  /** 按 id 取单条线索；不存在返回 null */
  ipcMain.handle(LEAD_GET, withChannelLog(LEAD_GET, guard((_e, args) => coreLeadGet(args))));
  /** 新建或更新线索（FR-E9 去重网关三态，编排见 core/leads.core.ts） */
  ipcMain.handle(LEAD_UPSERT, withChannelLog(LEAD_UPSERT, guard((_e, args) => coreLeadUpsert(args))));
  /**
   * 批量导入线索（C-1 疑点：直落库不过 FR-E9 网关，待确认批量侧是否有独立去重）。
   * 返回每个条目的 id 数组，与入参顺序对应。
   */
  ipcMain.handle(LEAD_BATCH_INSERT, withChannelLog(LEAD_BATCH_INSERT, guard((_e, args) => coreLeadBatchInsert(args))));
  /** 分页查询重复线索队（疑似重复对列表） */
  ipcMain.handle(LEAD_DUPE_LIST, withChannelLog(LEAD_DUPE_LIST, guard((_e, args) => coreLeadDupeList(args))));
  /** 处理一条重复记录：action='merge' 合并到主档 / 'dismiss' 标记非重复忽略 */
  ipcMain.handle(LEAD_DUPE_RESOLVE, withChannelLog(LEAD_DUPE_RESOLVE, guard((_e, args) => coreLeadDupeResolve(args))));
  /** 手动合并两条线索（masterId 为主档，opts 控制字段取舍）；产生 mergeId 供回滚 */
  ipcMain.handle(LEAD_MERGE, withChannelLog(LEAD_MERGE, guard((_e, args) => coreLeadMerge(args))));
  /** 按 mergeId 撤销一次合并（恢复被合并档） */
  ipcMain.handle(LEAD_UNDO_MERGE, withChannelLog(LEAD_UNDO_MERGE, guard((_e, args) => coreLeadUndoMerge(args))));
  /** 局部更新线索字段（patch 为增量字段） */
  ipcMain.handle(LEAD_UPDATE, withChannelLog(LEAD_UPDATE, guard((_e, args) => coreLeadUpdate(args))));
  /** 人工质检结论回填（quality 评级 + 复核说明） */
  ipcMain.handle(LEAD_REVIEW_QUALITY, withChannelLog(LEAD_REVIEW_QUALITY, guard((_e, args) => coreLeadReviewQuality(args))));
  /** 删除单条线索 */
  ipcMain.handle(LEAD_REMOVE, withChannelLog(LEAD_REMOVE, guard((_e, args) => coreLeadRemove(args))));
  /** 线索转化：生成合同（opts 可带金额与商品明细）；触发合同侧建立记录 */
  ipcMain.handle(LEAD_CONVERT_TO_CONTRACT, withChannelLog(LEAD_CONVERT_TO_CONTRACT, guard((_e, args) => coreLeadConvertToContract(args))));
  /** 清空全部线索（测试/重置场景） */
  ipcMain.handle(LEAD_CLEAR, withChannelLog(LEAD_CLEAR, guard(() => coreLeadClear())));
  /** 线索总数 */
  ipcMain.handle(LEAD_COUNT, withChannelLog(LEAD_COUNT, guard(() => coreLeadCount())));

  /* ---------- Agent 写/读通道（MCP zhike_create/get_lead、zhike_add_followup、zhike_update_strategy_step 同源） ---------- */
  /** 新增线索（手机号软去重 + sourceRef 溯源审计；平铺形状，校验在 core） */
  ipcMain.handle(LEAD_CREATE, withChannelLog(LEAD_CREATE, guard((_e, args) => coreLeadCreate(args as Record<string, unknown>))));
  /** 线索详情：本体 + 跟进记录 + 关联评论线索 */
  ipcMain.handle(LEAD_DETAIL, withChannelLog(LEAD_DETAIL, guard((_e, args) => coreLeadDetail(args as Record<string, unknown>))));
  /** 追加跟进记录（lead_followups + follow_up_history 同事务） */
  ipcMain.handle(LEAD_ADD_FOLLOWUP, withChannelLog(LEAD_ADD_FOLLOWUP, guard((_e, args) => coreLeadAddFollowup(args as Record<string, unknown>))));
  /** 跟进策略单步改写（leadId / commentLeadId 二选一；operator=workbuddy） */
  ipcMain.handle(LEAD_UPDATE_STRATEGY_STEP, withChannelLog(LEAD_UPDATE_STRATEGY_STEP, guard((_e, args) => coreLeadStrategyStepUpdate(args as Record<string, unknown>))));
}
