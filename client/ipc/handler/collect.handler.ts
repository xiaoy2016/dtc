/**
 * IPC Handler · 采集执行台域：collect:*。
 * 原位于 services/collect/ipc.ts（服务域自注册），8 层架构归位迁入 ipc/。
 * 契约返回裸值（非 {ok,data} 包装），handler 直接转发 facade；异常经 guard 收口
 * 抛给渲染层 catch（数据型通道纪律）。
 * 2026-12-11 接口契约补齐：只读 7 通道之外新增 10 条采集触发/管理通道
 * （MCP zhike_ext_* / zhike_rule_set / zhike_task_* / zhike_dataset_export 同源），
 * 校验收口 ipc/core/collect-ops.core.ts（MCP 侧注入 deps 桩、IPC 侧注入 facade）。
 */
import path from 'node:path';
import { app, ipcMain } from 'electron';
import {
  COLLECT_TASKS, COLLECT_TASK_STATUS, COLLECT_RULES, COLLECT_DATASET,
  COLLECT_TRACE, COLLECT_EVIDENCE_READ, COLLECT_EVIDENCE_OPEN,
  COLLECT_EXT_STATUS, COLLECT_EXT_TABS, COLLECT_EXT_OPEN, COLLECT_EXT_CLOSE,
  COLLECT_EXT_SNAPSHOT, COLLECT_RULE_SET, COLLECT_EXT_TASK_RUN,
  COLLECT_TASK_RETRY, COLLECT_TASK_PAUSE, COLLECT_DATASET_EXPORT,
} from '../channel/collect.channel';
import {
  validateCollectTasks, validateCollectTaskStatus, validateCollectDataset,
  validateCollectEvidenceRead, validateCollectEvidenceOpen,
} from '../validator/collect.validator';
import { guard, withTimeout } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import * as facade from '../../services/collect/facade';
import {
  coreExtOpen, coreExtClose, coreExtSnapshot, coreRuleSet, coreExtTaskRun,
  coreTaskRetry, coreTaskPause, coreDatasetExport,
} from '../core/collect-ops.core';

export function registerCollectHandler(): void {
  ipcMain.handle(COLLECT_TASKS, withChannelLog(COLLECT_TASKS, guard((_e, args) => {
    const { limit } = validateCollectTasks(args);
    return facade.taskList(limit ?? 50);
  })));
  ipcMain.handle(COLLECT_TASK_STATUS, withChannelLog(COLLECT_TASK_STATUS, guard((_e, args) => {
    const { taskId } = validateCollectTaskStatus(args);
    return facade.taskStatus(taskId);
  })));
  ipcMain.handle(COLLECT_RULES, withChannelLog(COLLECT_RULES, guard(() => facade.ruleList())));
  ipcMain.handle(COLLECT_DATASET, withChannelLog(COLLECT_DATASET, guard((_e, args) => {
    const query = validateCollectDataset(args);
    return facade.datasetList(query);
  })));
  // 全链溯源：入参整体为对象载荷（leadId/taskId/datasetId 至少其一，facade 内校验）
  ipcMain.handle(COLLECT_TRACE, withChannelLog(COLLECT_TRACE, guard((_e, args) =>
    facade.trace(args))));
  // v23 原文截图：渲染层读 dataUrl 展示 / 系统看图工具打开原图（facade 内做路径白名单）
  ipcMain.handle(COLLECT_EVIDENCE_READ, withChannelLog(COLLECT_EVIDENCE_READ, guard((_e, args) => {
    const { file } = validateCollectEvidenceRead(args);
    return facade.evidenceRead(file);
  })));
  ipcMain.handle(COLLECT_EVIDENCE_OPEN, withChannelLog(COLLECT_EVIDENCE_OPEN, guard((_e, args) => {
    const { file } = validateCollectEvidenceOpen(args);
    return facade.evidenceOpen(file);
  })));

  /* ---------- 采集触发/管理（2026-12-11 接口契约补齐；校验在 core/collect-ops.core.ts） ---------- */
  /** 浏览器桥连接状态（listening/port/connected；采集前先探测） */
  ipcMain.handle(COLLECT_EXT_STATUS, withChannelLog(COLLECT_EXT_STATUS, guard(() => facade.extStatus())));
  /** 列出扩展侧全部 http(s) 标签页（chrome:// 特权页不返回） */
  ipcMain.handle(COLLECT_EXT_TABS, withChannelLog(COLLECT_EXT_TABS, guard(() => facade.extTabs())));
  /** 指挥扩展新开标签页加载目标 URL（http/https，等 complete 后返回 tabId；含页面加载等待，超时 60s） */
  ipcMain.handle(COLLECT_EXT_OPEN, withChannelLog(COLLECT_EXT_OPEN, guard(withTimeout(60_000, (_e, args) =>
    coreExtOpen(args as Record<string, unknown>, (url) => facade.extOpen(url))))));
  /** 关闭扩展侧标签页 */
  ipcMain.handle(COLLECT_EXT_CLOSE, withChannelLog(COLLECT_EXT_CLOSE, guard((_e, args) =>
    coreExtClose(args as Record<string, unknown>, (tabId) => facade.extClose(tabId)))));
  /** 当前页结构快照（供 AI 编写采集规则；settleMs 水合等待，超时 60s） */
  ipcMain.handle(COLLECT_EXT_SNAPSHOT, withChannelLog(COLLECT_EXT_SNAPSHOT, guard(withTimeout(60_000, (_e, args) =>
    coreExtSnapshot(args as Record<string, unknown>, (input) => facade.extSnapshot(input))))));
  /** 保存/更新采集规则（同 id version+1 留痕） */
  ipcMain.handle(COLLECT_RULE_SET, withChannelLog(COLLECT_RULE_SET, guard((_e, args) =>
    coreRuleSet(args as Record<string, unknown>, (rule) => facade.ruleSet(rule)))));
  /** 执行采集任务（ruleId|rule 二选一；后台执行，进度轮询 taskStatus） */
  ipcMain.handle(COLLECT_EXT_TASK_RUN, withChannelLog(COLLECT_EXT_TASK_RUN, guard((_e, args) =>
    coreExtTaskRun(args as Record<string, unknown>, (input) => facade.extTaskRun(input)))));
  /** 重试采集任务（failed/skipped 条目重置 pending 续采） */
  ipcMain.handle(COLLECT_TASK_RETRY, withChannelLog(COLLECT_TASK_RETRY, guard((_e, args) =>
    coreTaskRetry(args as Record<string, unknown>, (taskId) => facade.taskRetry(taskId)))));
  /** 暂停采集任务（置 Paused；已采部分保留） */
  ipcMain.handle(COLLECT_TASK_PAUSE, withChannelLog(COLLECT_TASK_PAUSE, guard((_e, args) =>
    coreTaskPause(args as Record<string, unknown>, (taskId) => facade.taskPause(taskId)))));
  /** 导出采集数据集 CSV（落盘 exports/ 返回路径；目录注入 userData 口径；大数据量可能较久，超时 120s） */
  ipcMain.handle(COLLECT_DATASET_EXPORT, withChannelLog(COLLECT_DATASET_EXPORT, guard(withTimeout(120_000, (_e, args) =>
    coreDatasetExport(
      args as Record<string, unknown>,
      { exportDir: path.join(app.getPath('userData'), 'exports'), dbDir: app.getPath('userData') },
      (input) => facade.datasetExport(input),
    )))));
}
