/**
 * IPC 接口定义 · 采集执行台域（只读窗口）：collect:*（主进程侧）。
 * 原位于 services/collect/ipc.ts（服务域自注册），8 层架构归位迁入 ipc/。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { CollectTask, CollectRuleSummary, CollectDatasetRecord, CollectTraceResult } from '../../shared/contract/collect';
import type * as facade from '../../services/collect/facade';

export type { CollectTask, CollectRuleSummary, CollectDatasetRecord, CollectTraceResult };

/* ---------- 任务/规则/产物 ---------- */
export interface CollectTasksArgs { limit?: number }
export type CollectTasksResult = CollectTask[];
export interface CollectTaskStatusArgs { taskId: string }
export type CollectTaskStatusResult = ReturnType<typeof facade.taskStatus>;
export type CollectRulesResult = CollectRuleSummary[];
export interface CollectDatasetArgs { taskId?: string; limit?: number }
export type CollectDatasetResult = ReturnType<typeof facade.datasetList>;

/* ---------- 全链溯源 ---------- */
export type CollectTraceArgs = Parameters<typeof facade.trace>[0];

/* ---------- v23 原文截图（facade 内做路径白名单） ---------- */
export interface CollectEvidenceReadArgs { file: string }
export type CollectEvidenceReadResult = ReturnType<typeof facade.evidenceRead>;
export interface CollectEvidenceOpenArgs { file: string }
