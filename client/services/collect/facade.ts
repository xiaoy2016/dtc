/**
 * 采集引擎域门面（facade）—— 生产依赖装配 + 调度器/MCP 工具面统一入口
 *
 * 职责（docs/archive/05-扩展采集引擎MVP.md §B2/B3）：
 *   - 把 browser-bridge（browserCommand）+ rpaAudit + 系统时钟装配为引擎默认 deps（产品零 mock）
 *   - 调度触发：schedulerCollect（ensureTask + runTask，await 到任务收口）
 *   - MCP 工具面：ext_status / ext_snapshot / ext_tabs / ext_open / ext_close /
 *     rule_set / rule_list / ext_task_run / task_status / task_list / task_retry / task_pause /
 *     dataset_list / dataset_export
 *
 * 后台执行纪律：ext_task_run / task_retry 触发 runTask 不阻塞工具调用（采集可长达分钟级），
 * 进度经 capture_tasks / task_items / dataset 轮询（zhike_task_status / zhike_dataset_list）。
 */
import path from 'node:path';
import fs from 'node:fs';
import { browserCommand, bridgeStatus, ensureExtensionConnected } from '../bridge/browser-bridge';
import { rpaAudit } from '../collect/audit-db';
import { userDataDir } from '../sqlite/connection';
import type { RpaAuditEntry } from '../../shared/contract/rpa-audit';
import { csvField } from '../leads-csv';
import {
  createTask,
  ensureTask,
  estimateTaskSeconds,
  isTaskRunning,
  pauseTask,
  runTask,
  saveValidatedRule,
  type CollectDeps,
  type TaskSummary,
} from './engine';
import { collectStore, type DatasetRow, type RuleRow, type TaskItemRow, type TaskRow } from './db';
import { trace as traceQuery, type TraceInput, type TraceResult } from './trace';

/** 系统时钟端口 */
const systemClock = { now: () => new Date().toISOString(), nowMs: () => Date.now() };

/**
 * v23 原文截图落盘（采集成功留证）：<userData>/evidence/collect/<taskId>/<seq>-<ts>.jpg
 * 归入既有 evidence 生命周期体系（lifecycle.ts raw 180 天清理自动覆盖）。
 * dataUrl 前缀校验（只接受 data:image/jpeg;base64,）；写入失败返回 null（不阻塞采集）。
 */
const evidenceStore = {
  save(taskId: string, seq: number, dataUrl: string): Promise<string | null> {
    return Promise.resolve((() => {
      const m = /^data:image\/(jpeg|png);base64,([\s\S]+)$/.exec(dataUrl);
      if (!m) return null;
      const dir = path.join(userDataDir(), 'evidence', 'collect', taskId);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${String(seq).padStart(3, '0')}-${Date.now()}.${m[1] === 'png' ? 'png' : 'jpg'}`);
      fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
      return file;
    })());
  },
};

/** 生产默认依赖：真桥 + 真审计 + 截图留证（引擎本体保持 DI 纯逻辑，测试注入假桥） */
const defaultDeps: CollectDeps = { command: browserCommand, audit: rpaAudit, clock: systemClock, evidence: evidenceStore };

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

/** 当前页结构快照（供 AI 生成采集规则）：{ title, url, anchorsSample, topSelectors } */
export function extSnapshot(args: { tabId?: number; settleMs?: number } = {}): Promise<unknown> {
  // IT-1：重水合页（YouTube 等）快照需要缓冲——settleMs 透传给扩展固定等待（默认 4000）
  return browserCommand('extract_page', { tabId: args.tabId, snapshot: true, rule: { settleMs: args.settleMs ?? 4000 } });
}

/** 枚举扩展侧全部 http(s) 标签页（诊断/规则校准/批量采集选页） */
export function extTabs(): Promise<unknown> {
  return browserCommand('get_tabs');
}

/** 指挥扩展打开目标页（规则校准前 Agent 自主开页，无需用户手动开） */
export function extOpen(url: string): Promise<unknown> {
  return browserCommand('open_url', { url });
}

/** 关闭校准用的临时标签页（避免污染用户浏览器窗口） */
export function extClose(tabId: number): Promise<unknown> {
  return browserCommand('close_tab', { tabId });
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
): { started: boolean; taskId: string; ruleId: string; total: number; status: string; estimatedSeconds: number } {
  const at = nowIso();
  let taskId: string;
  let ruleId: string;
  let total: number;
  let settleMs = 4000;
  if (input.rule !== undefined && input.rule !== null) {
    const created = createTask(input.rule, input.urls, at);
    taskId = created.taskId;
    ruleId = created.ruleId;
    total = created.total;
    const saved = collectStore.getRule(ruleId);
    settleMs = saved?.rule.settleMs ?? 4000;
  } else if (typeof input.ruleId === 'string' && input.ruleId.trim()) {
    const ensured = ensureTask(input.ruleId.trim(), input.urls, at);
    taskId = ensured.taskId;
    ruleId = input.ruleId.trim();
    total = ensured.total;
    const saved = collectStore.getRule(ruleId);
    settleMs = saved?.rule.settleMs ?? 4000;
  } else {
    throw new Error('缺少必填参数：ruleId（已存规则 id）或 rule（内联规则对象）二选一');
  }
  // 方向反转（v2）：客户端主动拉起链路——检测浏览器/扩展，未连则拉起并等自动配对，再后台执行。
  // ensure 内部不抛（超时返回 connected:false）；未连上时 runTask 首条命令抛可读错误 → 审计收口。
  void ensureExtensionConnected()
    .then(() => runTask(taskId, defaultDeps))
    .catch((err) => auditBackgroundFailure(taskId, err));
  return { started: true, taskId, ruleId, total, status: 'Running', estimatedSeconds: estimateTaskSeconds(total, settleMs) };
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
  // 主动拉起链路：调度触发同样先确保扩展在线（测试注入 deps 时跳过拉起——prod deps 才 ensure）
  if (deps === defaultDeps) await ensureExtensionConnected();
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
  // 主动拉起链路：重试同样先确保扩展在线再后台续跑
  void ensureExtensionConnected()
    .then(() => runTask(taskId, defaultDeps))
    .catch((err) => auditBackgroundFailure(taskId, err));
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
 * 复用 mcp/export-csv 的 csvField 编码约定。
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
/* 全链溯源（zhike_trace：线索/数据 → 任务 → 规则版本 → 审计）            */
/* ------------------------------------------------------------------ */

/** 溯源查询：leadId / taskId / datasetId 三选一（实现在 collect/trace.ts，此处仅转发） */
export function trace(input: TraceInput): TraceResult {
  return traceQuery(input);
}

/* ------------------------------------------------------------------ */
/* 原文截图读取 / 打开（渲染层展示用；路径必须落在 evidence/collect 内）    */
/* ------------------------------------------------------------------ */

/** 读截图为 dataUrl（渲染层 <img> 直接可用）；非 evidence/collect 内路径拒绝（防任意文件读） */
export function evidenceRead(file: string): { dataUrl: string } {
  const root = path.join(userDataDir(), 'evidence', 'collect');
  const resolved = path.resolve(file);
  if (!resolved.startsWith(root + path.sep)) throw new Error(`非法路径：截图只能读取 ${root} 内的文件`);
  if (!fs.existsSync(resolved)) throw new Error(`截图文件不存在：${path.basename(resolved)}`);
  const ext = path.extname(resolved).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
  return { dataUrl: `data:${mime};base64,${fs.readFileSync(resolved).toString('base64')}` };
}

/** 用系统默认看图工具打开原图 */
export async function evidenceOpen(file: string): Promise<{ opened: boolean }> {
  const { shell } = await import('electron');
  const root = path.join(userDataDir(), 'evidence', 'collect');
  const resolved = path.resolve(file);
  if (!resolved.startsWith(root + path.sep)) throw new Error(`非法路径：截图只能打开 ${root} 内的文件`);
  return { opened: await shell.openPath(resolved) === '' };
}

/* ------------------------------------------------------------------ */
/* 类型再出口（bootstrap / 工具面引用）                                  */
/* ------------------------------------------------------------------ */

export type { TaskSummary, TraceInput, TraceResult };
