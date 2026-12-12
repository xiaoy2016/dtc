/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 采集执行台域（v2026-12，只读数据链）。
 */
import type { FollowUpStrategy } from './lead';

/* ------------------------------ 采集执行台（v2026-12） ------------------------------ */

/**
 * 采集执行台数据链 API（任务 + 采集产物 + 全链溯源，全程只读）。
 * 分工：DTC 只采集 + 存储 + 打标；线索由 WorkBuddy（外部 AI Agent）分析写入。
 * IPC 直转 collect facade（taskList/taskStatus/ruleList/datasetList/trace），零新逻辑。
 */
export interface CollectTask {
  id: string;
  ruleId: string;
  status: 'Pending' | 'Running' | 'Paused' | 'Done' | 'Failed';
  total: number;
  done: number;
  failed: number;
  /** 累计提取条数（去重前，v15+） */
  collected: number;
  /** 累计去重跳过条数（v15+） */
  skipped: number;
  /** 累计采集页数（v21+，extract_page 调用次数） */
  pagesVisited: number;
  /** 累计翻页次数（v21+，click_next 调用次数） */
  paginates: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface CollectTaskItem {
  taskId: string;
  url: string;
  seq: number;
  status: 'pending' | 'ok' | 'failed' | 'skipped';
  attempts: number;
  error: string | null;
  capturedAt: string | null;
  /** 原文截图绝对路径（v23+，采集成功后 captureVisibleTab 留证；未截图为 null） */
  evidencePath: string | null;
}

export interface CollectRuleSummary {
  id: string;
  name: string;
  version: number;
  startUrls: string[];
  fields: number;
  updatedAt: string;
}

export interface CollectDatasetRecord {
  id: string;
  taskId: string;
  ruleId: string;
  url: string;
  record: Record<string, unknown>;
  capturedAt: string;
}

export interface CollectTraceResult {
  entry: 'lead' | 'task' | 'dataset';
  found: boolean;
  /** 采集通道判定：extension-engine=扩展引擎（dataset 链）/ rpa-or-api=RPA·API 通道（capture_run 链）/ unknown */
  channel: 'extension-engine' | 'rpa-or-api' | 'unknown';
  note?: string;
  commentLeads: Array<{
    id: string; platform: string; contentRef: string; sourceType: string; authorName: string;
    commentText: string; stage: string; intentScore: number; importedLeadId: string | null;
    /** v17.6 跟进策略（溯源项内点击展开查看；无策略为 null） */
    followUpStrategy?: FollowUpStrategy | null;
    firstSeenAt: string; lastSeenAt: string;
  }>;
  crmLead: { id: string; name: string; source: string; status: string; grade: string; createdAt: string } | null;
  datasetRows: Array<{ id: string; taskId: string; ruleId: string; url: string; record: Record<string, unknown>; capturedAt: string }>;
  captureRun: { id: string; platform: string; keywordSummary: string | null; status: string; collected: number; startedAt: string; finishedAt: string | null } | null;
  chains: Array<{
    task: CollectTask;
    rule: { id: string; name: string; version: number; startUrls: string[]; updatedAt: string } | null;
    items: CollectTaskItem[];
    datasetCount: number;
  }>;
  audit: Array<{
    id: string; runId: string; at: string; event: string; platform: string; scriptVersion: string; detail: string;
  }>;
}

export interface CollectApi {
  /** 采集任务列表（新任务在前） */
  tasks(limit?: number): Promise<CollectTask[]>;
  /** 任务详情（任务行 + 条目明细，断点续采进度） */
  taskStatus(taskId: string): Promise<{ task: CollectTask; items: CollectTaskItem[] }>;
  /** 规则摘要列表（执行台显示规则名 + 版本） */
  rules(): Promise<CollectRuleSummary[]>;
  /** 采集产物查询（可按 taskId 过滤） */
  dataset(query?: { taskId?: string; limit?: number }): Promise<{ count: number; records: CollectDatasetRecord[] }>;
  /** 全链溯源：线索/任务/采集记录 三选一 → 任务链 → 规则版本 → 审计事件 */
  trace(input: { leadId?: string; taskId?: string; datasetId?: string }): Promise<CollectTraceResult>;
  /** 读原文截图为 dataUrl（渲染层 <img> 直接可用；仅 evidence/collect 内路径） */
  evidenceRead(file: string): Promise<{ dataUrl: string }>;
  /** 用系统默认看图工具打开原图 */
  evidenceOpen(file: string): Promise<{ opened: boolean }>;
}
