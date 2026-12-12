/**
 * IPC Handler · 飞轮域（v17.8 Skill 闭环）：flywheel:*。
 * 快照固化 / 转化判断 / 飞轮经验；业务语义（存在性/枚举/三选一校验）收口在
 * services/sqlite/flywheel + ipc/core/flywheel.core.ts（MCP zhike_snapshot_* /
 * zhike_assess_conversion / zhike_record_experience / zhike_list_experience 同一 core）。
 */
import { ipcMain } from 'electron';
import {
  FLYWHEEL_SNAPSHOT_SAVE, FLYWHEEL_SNAPSHOT_LIST, FLYWHEEL_ASSESS_CONVERSION,
  FLYWHEEL_EXPERIENCE_RECORD, FLYWHEEL_EXPERIENCE_LIST,
} from '../channel/flywheel.channel';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import {
  coreSnapshotSave, coreSnapshotList, coreAssessConversion,
  coreExperienceRecord, coreExperienceList,
} from '../core/flywheel.core';
import { listShape } from '../core/shape';

export function registerFlywheelHandler(): void {
  /** 保存采集快照（platform + sourceUrl 必填；返回 snapshotId） */
  ipcMain.handle(FLYWHEEL_SNAPSHOT_SAVE, withChannelLog(FLYWHEEL_SNAPSHOT_SAVE, guard((_e, args) =>
    coreSnapshotSave(args as Record<string, unknown>))));
  /** 查询采集快照（campaignId/platform/taskId 过滤，时间倒序；契约形状 {items, count}） */
  ipcMain.handle(FLYWHEEL_SNAPSHOT_LIST, withChannelLog(FLYWHEEL_SNAPSHOT_LIST, guard((_e, args) =>
    listShape(coreSnapshotList(args as Record<string, unknown>) as unknown[], 'snapshots'))));
  /** 转化判断留痕（三选一主体；verdict=convert/hold/discard） */
  ipcMain.handle(FLYWHEEL_ASSESS_CONVERSION, withChannelLog(FLYWHEEL_ASSESS_CONVERSION, guard((_e, args) =>
    coreAssessConversion(args as Record<string, unknown>))));
  /** 沉淀飞轮经验（category/pattern/lesson 必填） */
  ipcMain.handle(FLYWHEEL_EXPERIENCE_RECORD, withChannelLog(FLYWHEEL_EXPERIENCE_RECORD, guard((_e, args) =>
    coreExperienceRecord(args as Record<string, unknown>))));
  /** 读取飞轮经验（confidence 倒序；契约形状 {items, count}） */
  ipcMain.handle(FLYWHEEL_EXPERIENCE_LIST, withChannelLog(FLYWHEEL_EXPERIENCE_LIST, guard((_e, args) =>
    listShape(coreExperienceList(args as Record<string, unknown>) as unknown[], 'experiences'))));
}
