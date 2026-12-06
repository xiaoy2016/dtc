/**
 * 采集引擎域门面（facade）—— 生产依赖装配 + 调度器/MCP 工具面统一入口
 *
 * 职责（docs/工作流/05-扩展采集引擎MVP.md §B2/B3）：
 *   - 把 browser-bridge（browserCommand）+ rpaAudit + 系统时钟装配为引擎默认 deps（产品零 mock）
 *   - 调度触发：schedulerCollect（ensureTask + runTask，await 到任务收口）
 *   - MCP 工具面：ext_status / ext_token / ext_snapshot / rule_set / rule_list / ext_task_run /
 *     task_status / task_list / task_retry / task_pause / dataset_list / dataset_export
 *
 * 后台执行纪律：ext_task_run / task_retry 触发 runTask 不阻塞工具调用（采集可长达分钟级），
 * 进度经 capture_tasks / task_items / dataset 轮询（zhike_task_status / zhike_dataset_list）。
 */
import path from 'node:path';
import fs from 'node:fs';
import { browserCommand, bridgeStatus, ensureBridgeToken } from '../bridge/browser-bridge';
import { rpaAudit } from '../comment-rpa/db';
import type { RpaAuditEntry } from '../../../packages/comment-rpa/src/types';
import { csvField } from '../mcp-http/export-csv';
import {
  createTask,
  ensureTask,
  isTaskRunning,
  pauseTask,
  runTask,
  saveValidatedRule,
  type CollectDeps,
  type TaskSummary,
} from './engine';
import { collectStore, type DatasetRow, type RuleRow, type TaskItemRow, type TaskRow } from './db';

/** 系统时钟端口 */
const systemClock = { now: () => new Date().toISOString(), nowMs: () => Date.now() };

/** 生产默认依赖：真桥 + 真审计（引擎本体保持 DI 纯逻辑，测试注入假桥） */
const defaultDeps: CollectDeps = { command: browserCommand, audit: rpaAudit, clock: systemClock };

function nowIso(): string {
  return new Date().toISOString();
}

/** 后台运行的失败兜底：审计留痕（进度与失败状态已落库，此处只补一条可读审计） */
function auditBackgroundFailure(taskId: string, err: unknown): void {
  const entry: RpaAuditEntry = {
    id: `rpaudit_${Date.now().toString(36)}_bgerr`,
    runId: taskId,
    at: nowIso(),
    event: 'collect-task',
    platform: '-',
    scriptVersion: '-',
    detail: `后台执行异常收口：${err instanceof Error ? err.message : String(err)}`,
  };
  try { rpaAudit.append(entry); } catch { /* 审计失败不影响主流程 */ }
}

/* ------------------------------------------------------------------ */
/* 扩展桥状态（zhike_ext_* 工具契约）                                    */
/* ------------------------------------------------------------------ */

export function extStatus(): ReturnType<typeof bridgeStatus> {
  return bridgeStatus();
}

/** 完整 token（本机信任模型：Agent 与客户端同机同用户） */
export function extToken(): { token: string; hint: string } {
  const token = ensureBridgeToken();
  return { token, hint: `${token.slice(0, 6)}…` };
}

/** 当前页结构快照（供 AI 生成采集规则）：{ title, url, anchorsSample, topSelectors } */
export function extSnapshot(args: { tabId?: number } = {}): Promise<unknown> {
  return browserCommand('extract_page', { tabId: args.tabId, snapshot: true });
}

/* ------------------------------------------------------------------ */
/* 规则与任务                                                          */
/* ------------------------------------------------------------------ */

export function ruleSet(raw: unknown): { id: string; name: string; version: number; updatedAt: string } {
  const rule = saveValidatedRule(raw, nowIso());
  return { id: rule.id, name: rule.name, version: rule.savedVersion, updatedAt: rule.updatedAt };
}

export function ruleList(): Array<{ id: string; name: string; version: number; startUrls: string[]; fields: number; updatedAt: string }> {
  return collectStore.listRules().map((r: RuleRow) => ({
    id: r.id,
    name: r.name,
    version: r.version,
    startUrls: r.rule.startUrls,
    fields: r.rule.fields.length,
    updatedAt: r.updatedAt,
  }));
}

/**
 * 执行采集任务（MCP zhike_ext_task_run）：ruleId（已存规则）或内联 rule 二选一，
 * urls 可覆盖起始 URL。任务建立后立即返回，后台执行，进度经 zhike_task_status 轮询。
 */
export function extTaskRun(
  input: { ruleId?: string; rule?: unknown; urls?: string[] } = {},
): { started: boolean; taskId: string; ruleId: string; total: number; status: string } {
  const at = nowIso();
  let taskId: string;
  let ruleId: string;
  let total: number;
  if (input.rule !== undefined && input.rule !== null) {
    const created = createTask(input.rule, input.urls, at);
    taskId = created.taskId;
    ruleId = created.ruleId;
    total = created.total;
  } else if (typeof input.ruleId === 'string' && input.ruleId.trim()) {
    const ensured = ensureTask(input.ruleId.trim(), input.urls, at);
    taskId = ensured.taskId;
    ruleId = input.ruleId.trim();
    total = ensured.total;
  } else {
    throw new Error('缺少必填参数：ruleId（已存规则 id）或 rule（内联规则对象）二选一');
  }
  void runTask(taskId, defaultDeps).catch((err) => auditBackgroundFailure(taskId, err));
  return { started: true, taskId, ruleId, total, status: 'Running' };
}

/**
 * 调度触发入口（scheduler rpa-capture → collect）：ensureTask + await runTask。
 * 返回 { started, runId=taskId, reason? }；异常向上抛由 scheduler fireSchedule 兜底为单条 rejected。
 * deps 可注入（测试假桥）；缺省用生产依赖（真桥）。
 */
export async function schedulerCollect(
  payload: { ruleId?: unknown; urls?: unknown },
  deps: CollectDeps = defaultDeps,
): Promise<{ started: boolean; runId: string; taskId: string; reason?: string }> {
  const ruleId = typeof payload?.ruleId === 'string' ? payload.ruleId.trim() : '';
  if (!ruleId) {
    return {
      started: false,
      runId: '',
      taskId: '',
      reason: '调度 payload 缺少 ruleId（collect 通道契约：{ ruleId, urls? }——旧 targets 载荷已随 Playwright 通道删除）',
    };
  }
  const urls = Array.isArray(payload?.urls) ? (payload.urls as unknown[]).filter((u): u is string => typeof u === 'string') : undefined;
  const ensured = ensureTask(ruleId, urls);
  const summary = await runTask(ensured.taskId, deps);
  return { started: true, runId: ensured.taskId, taskId: ensured.taskId };
}

/** 任务详情（任务行 + 条目明细，断点续采进度可见） */
export function taskStatus(taskId: string): { task: TaskRow; items: TaskItemRow[] } {
  const task = collectStore.getTask(taskId);
  if (!task) throw new Error(`采集任务 ${taskId} 不存在`);
  return { task, items: collectStore.listItems(taskId) };
}

/** 任务列表（新任务在前） */
export function taskList(limit = 50): TaskRow[] {
  return collectStore.listTasks(limit);
}

/** 暂停任务（DB 状态即暂停信号：runTask 每轮检查，跨进程安全） */
export function taskPause(taskId: string): { paused: boolean; taskId: string } {
  pauseTask(taskId);
  return { paused: true, taskId };
}

/** 重试任务：failed 项 → pending，后台续跑同一任务（断点续采） */
export function taskRetry(taskId: string): { reset: number; started: boolean; note?: string } {
  const task = collectStore.getTask(taskId);
  if (!task) throw new Error(`采集任务 ${taskId} 不存在`);
  // 与 engine.retryTask 同源的单飞锁预检：执行中重试会先重置 failed→pending 再被运行锁拒绝（重置白做）
  if (isTaskRunning(taskId)) return { reset: 0, started: false, note: `任务正在执行中，收口后再重试` };
  const reset = collectStore.resetFailedItems(taskId);
  if (reset === 0) return { reset: 0, started: false, note: '无失败项可重试' };
  void runTask(taskId, defaultDeps).catch((err) => auditBackgroundFailure(taskId, err));
  return { reset, started: true };
}

/* ------------------------------------------------------------------ */
/* 数据集（查询 + CSV 导出）                                            */
/* ------------------------------------------------------------------ */

export function datasetList(query: { taskId?: string; limit?: number } = {}): { count: number; records: Array<Record<string, unknown>> } {
  const rows = collectStore.listDataset(query);
  return { count: rows.length, records: rows.map(datasetToPlain) };
}

function datasetToPlain(r: DatasetRow): Record<string, unknown> {
  return { id: r.id, taskId: r.taskId, ruleId: r.ruleId, url: r.url, record: r.record, capturedAt: r.capturedAt };
}

/**
 * 数据集 CSV（RFC 4180 + BOM 由调用方写入）：列 = url, captured_at + 记录字段并集（排序稳定）。
 * 复用 mcp-http/export-csv 的 csvField 编码约定。
 */
export function buildDatasetCsv(taskId: string | undefined, max = 2000): { csv: string; count: number } {
  const rows = collectStore.listDataset({ ...(taskId ? { taskId } : {}), limit: max });
  const keys = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r.record)) keys.add(k);
  const columns = ['url', 'captured_at', ...[...keys].sort()];
  const lines = [columns.map(csvField).join(',')];
  for (const r of rows) {
    lines.push(
      columns.map((c) => {
        if (c === 'url') return r.url;
        if (c === 'captured_at') return r.capturedAt;
        return (r.record as Record<string, unknown>)[c];
      }).map(csvField).join(','),
    );
  }
  return { csv: lines.join('\r\n') + '\r\n', count: rows.length };
}

/** 数据集导出 CSV 落盘（复用现有导出目录约定：exportDir / <db 目录>/exports） */
export function datasetExport(
  args: { taskId?: string; outPath?: string; exportDir?: string; dbDir?: string } = {},
): { file: string; count: number; bytes: number } {
  if (!args.taskId) throw new Error('缺少必填参数 taskId');
  const { csv, count } = buildDatasetCsv(args.taskId);
  if (count === 0) throw new Error(`任务 ${args.taskId} 无采集记录可导出`);
  const dir = path.resolve(args.exportDir ?? path.join(args.dbDir ?? '.', 'exports'));
  // MCP 工具面防任意路径写：outPath 仅允许落在导出目录内（省略 outPath 即默认写入该目录）
  if (args.outPath !== undefined) {
    const out = path.resolve(args.outPath);
    if (out !== dir && !out.startsWith(dir + path.sep)) {
      throw new Error(`outPath 必须位于导出目录 ${dir} 内（省略 outPath 即默认写入该目录）`);
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const file = args.outPath ? path.resolve(args.outPath) : path.join(dir, `dataset-${args.taskId}-${Date.now()}.csv`);
  fs.writeFileSync(file, '\ufeff' + csv, 'utf8'); // BOM：Excel 直开中文不乱码
  return { file, count, bytes: fs.statSync(file).size };
}

/* ------------------------------------------------------------------ */
/* 类型再出口（bootstrap / 工具面引用）                                  */
/* ------------------------------------------------------------------ */

export type { TaskSummary };
