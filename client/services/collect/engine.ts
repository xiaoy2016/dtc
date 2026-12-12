/**
 * 通用采集任务引擎（B2）—— 规则驱动 + 本地 Chrome 扩展通道的任务编排（DI 纯逻辑）
 *
 * 流程（docs/archive/05-扩展采集引擎MVP.md §四.4）：
 *   createTask(rule, urls?)：校验/标准化规则 → saveRule（版本化）→ 建 task + task_items(pending)
 *   ensureTask(ruleId, urls?)：有未收口任务 → 复用（断点续采）；否则按已存规则建新任务
 *   runTask(taskId, deps)：取 pending 项逐 URL 执行（断点续采天然支持）：
 *     open_url → 循环 extract_page（记录按 dedup_key 去重入库；itemSelector 模式翻页受 limits 约束）
 *     → close_tab → task_items 标 ok/failed（失败自动重试一次，累计 attempts<3）→ 刷新任务进度
 *   pauseTask：置 Paused（DB 状态即暂停信号，runTask 每轮检查 —— 跨进程安全）
 *   retryTask：failed 项重置 pending 后 runTask
 *
 * deps 注入 { command, audit, clock }：测试注入假桥（DI，产品零 mock）；
 * 生产 facade 传 browserCommand + rpaAudit + 系统时钟。
 */
import { randomUUID } from 'node:crypto';
import {
  validateRule,
  ruleDedupKey,
  type CollectRule,
  RULE_LIMIT_BOUNDS,
} from '../../shared/contract/rule-contract';
import type { RpaAuditEntry } from '../../shared/contract/rpa-audit';
import {
  collectStore,
  type DatasetInsertRow,
  type TaskRow,
} from './db';

/** 单 URL 失败后的自动重试上限（累计 attempts < 3 时自动重试一次） */
const MAX_CUMULATIVE_ATTEMPTS = 3;

/** 采集引擎依赖端口（测试注入假桥；产品注入 browser-bridge 真实现） */
export interface CollectDeps {
  /** 浏览器指令通道（open_url / extract_page / click_next / close_tab / capture_page） */
  command: (action: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
  /** 审计端口（rpa_audit_log，event 'collect-task'） */
  audit: { append(entry: RpaAuditEntry): void };
  /** 时钟端口 */
  clock: { now(): string; nowMs(): number };
  /** 原文截图落盘端口（v23，可选——未注入时跳过截图；dataUrl → 保存，返回绝对路径或 null） */
  evidence?: { save(taskId: string, seq: number, dataUrl: string): Promise<string | null> };
}

/** 任务执行汇总（runTask 返回 / task_status 工具复用） */
export interface TaskSummary {
  taskId: string;
  ruleId: string;
  status: TaskRow['status'];
  total: number;
  done: number;
  failed: number;
  /** 本次运行提取条数（去重前） */
  extracted: number;
  /** 本次运行新增入库条数（去重后） */
  captured: number;
  /** 本次运行去重跳过条数（extracted - captured） */
  skipped: number;
  /** 本次运行 extract_page 调用次数（采集页数） */
  pagesVisited: number;
  /** 本次运行 click_next 调用次数（翻页次数） */
  paginates: number;
  finishedAt: string | null;
}

/** 进程内运行中任务（同任务不并发执行；跨进程互斥由 DB 状态 + pause 检查承担） */
const runningTasks = new Set<string>();
/** v17.3：进程内即时暂停信号（DB 状态负责跨进程；本集合负责同进程不等轮询窗口） */
const pauseSignals = new Set<string>();

/** 请求下一执行单元前暂停（同进程即时；DB 状态由 pauseTask 落库供跨进程读取）。模块内部使用，不外暴 */
function requestTaskPause(taskId: string): void {
  pauseSignals.add(taskId);
}
/** 清除暂停信号（任务启动/续跑时调用） */
function clearTaskPause(taskId: string): void {
  pauseSignals.delete(taskId);
}
/** 是否已暂停（进程内信号优先，DB 状态兜底跨进程） */
function isTaskPaused(taskId: string): boolean {
  return pauseSignals.has(taskId) || collectStore.getTask(taskId)?.status === 'Paused';
}

function audit(deps: CollectDeps, taskId: string, rule: CollectRule, detail: string): void {
  const entry: RpaAuditEntry = {
    id: `rpaudit_${deps.clock.nowMs().toString(36)}_${randomUUID().slice(0, 8)}`,
    runId: taskId,
    at: deps.clock.now(),
    event: 'collect-task',
    platform: '-',
    scriptVersion: `rule-v${rule.version}`,
    detail,
  };
  deps.audit.append(entry);
}

/** 发给扩展的提取载荷（只含页面提取所需字段，减法） */
function extractPayloadOf(rule: CollectRule): Record<string, unknown> {
  return {
    itemSelector: rule.itemSelector,
    fields: rule.fields,
    pagination: rule.pagination,
    // IT-1 补完（真机 E2E 揪出）：任务提取路径同样要带水合等待——懒加载评论流（YouTube）
    // 不等待就永远 0 条。normalizeRule 已把 limits.settleMs 折算到顶层并 clamp（4000~15000）。
    settleMs: rule.settleMs,
  };
}

interface ExtractPageResult {
  records?: unknown[];
  nextSelectorFound?: boolean;
  pageUrl?: string;
}

/** 单 URL 采集结果：extracted/inserted=去重前/后条数；pages/paginates=翻页深度；paused=被暂停中止；evidenceDataUrl=原文截图（best-effort） */
interface CollectOneUrlResult {
  extracted: number;
  inserted: number;
  pagesVisited: number;
  paginates: number;
  paused: boolean;
  evidenceDataUrl: string | null;
  /** 截图失败原因（best-effort 诊断留痕；成功为 null） */
  evidenceError: string | null;
}

/**
 * v17.3.2 预估时长（秒）：URL 数 × (settleMs + 1500ms open/close 缓冲)，上取整。
 * 翻页预算不计入（运行中由 v17.2 指标观测）；空任务仍返回正整数 1。
 */
export function estimateTaskSeconds(totalUrls: number, settleMs = 4000): number {
  const urls = Math.max(0, Math.floor(Number(totalUrls) || 0));
  const settle = Math.min(Math.max(Number(settleMs) || 4000, 0), 15000);
  return Math.max(1, Math.ceil((urls * (settle + 1500)) / 1000));
}

/** 单 URL 采集：open_url → 翻页循环 extract_page（去重入库）→ close_tab，返回提取/入库条数 */
async function collectOneUrl(
  taskId: string,
  rule: CollectRule,
  url: string,
  deps: CollectDeps,
): Promise<CollectOneUrlResult> {
  const openRes = (await deps.command('open_url', { url })) as { tabId?: number };
  const tabId = openRes?.tabId;
  if (typeof tabId !== 'number') throw new Error(`open_url 未返回 tabId：${url}`);

  const limits = rule.limits ?? {};
  const maxItems = limits.maxItems ?? RULE_LIMIT_BOUNDS.maxItems.default;
  const maxClicks = limits.maxClicks ?? RULE_LIMIT_BOUNDS.maxClicks.default;
  let clicks = 0;
  let extracted = 0;
  let inserted = 0;
  let pagesVisited = 0;
  let paused = false;
  let evidenceDataUrl: string | null = null;
  let evidenceError: string | null = null;

  try {
    while (true) {
      // v17.3.1：下一次 extract 前检查暂停（进程内信号即时，DB 状态兜底）
      if (isTaskPaused(taskId)) { paused = true; break; }
      const res = (await deps.command('extract_page', {
        tabId,
        rule: extractPayloadOf(rule),
      })) as ExtractPageResult;
      pagesVisited++;
      const records = Array.isArray(res?.records) ? res.records : [];

      const now = deps.clock.now();
      const rows: DatasetInsertRow[] = [];
      for (const rec of records) {
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
        const record = rec as Record<string, unknown>;
        rows.push({
          id: `ds-${randomUUID()}`,
          taskId,
          ruleId: rule.id,
          url: typeof res.pageUrl === 'string' && res.pageUrl ? res.pageUrl : url,
          recordJson: JSON.stringify(record),
          dedupKey: ruleDedupKey(record),
          capturedAt: now,
        });
      }
      inserted += collectStore.insertRecords(rows); // dedup_key UNIQUE 冲突忽略 = 内容去重
      extracted += records.length;

      if (!rule.pagination) break; // 无翻页：单页收口
      if (extracted >= maxItems) break; // maxItems（条数预算）
      // scroll 无 selector 模式：扩展对无 selector 翻页不上报 nextSelectorFound（滚动没有"末页"信号），
      // 不能按 nextSelectorFound 收口，否则滚动翻页永远停在第一页——按 maxClicks/maxItems 预算收口
      const scrollMode = rule.pagination.type === 'scroll' && !rule.pagination.selector;
      if (!scrollMode && !res?.nextSelectorFound) break; // 翻页元素不存在：到末页
      if (clicks >= maxClicks) break; // maxClicks（翻页/滚动上限）
      // v17.3.1：下一次翻页前也检查（长任务中途 pause 立即生效）
      if (isTaskPaused(taskId)) { paused = true; break; }
      await deps.command('click_next', {
        tabId,
        selector: rule.pagination.selector ?? null,
      });
      clicks++;
    }
    // v23 原文截图（best-effort，关页前截）：成功采集的页面必须留原网站内容凭证。
    // 截图失败（旧版扩展无 capture_page / 权限受限）不判失败——采集本体结果不受影响。
    if (deps.evidence) {
      try {
        const cap = (await deps.command('capture_page', { tabId })) as { dataUrl?: string };
        if (typeof cap?.dataUrl === 'string' && cap.dataUrl.startsWith('data:image/')) {
          evidenceDataUrl = cap.dataUrl;
        } else {
          evidenceError = 'capture_page 返回无 dataUrl（旧版扩展？）';
        }
      } catch (err) {
        // 截图失败留证跳过，不影响采集结果；原因进审计（旧版扩展/权限受限可观测）
        evidenceError = err instanceof Error ? err.message : String(err);
      }
    }
    return { extracted, inserted, pagesVisited, paginates: clicks, paused, evidenceDataUrl, evidenceError };
  } finally {
    try { await deps.command('close_tab', { tabId }); } catch { /* 关页失败不影响采集结果 */ }
  }
}

/** 校验并保存规则（createTask 第一步；独立导出供 zhike_rule_set 复用） */
export function saveValidatedRule(raw: unknown, atIso: string): CollectRule & { savedVersion: number } {
  const rule = validateRule(raw);
  const saved = collectStore.saveRule(rule, atIso);
  return { ...rule, version: saved.version, savedVersion: saved.version };
}

/** 建任务：校验/标准化规则 → saveRule → 建 task + task_items(pending) */
export function createTask(
  ruleInput: unknown,
  urlsOverride: string[] | undefined,
  atIso: string,
): { taskId: string; ruleId: string; total: number } {
  const rule = validateRule(ruleInput);
  const saved = collectStore.saveRule(rule, atIso);
  const urls = urlsOverride && urlsOverride.length > 0 ? urlsOverride : rule.startUrls;
  const { task } = collectStore.createTask(saved.rule, urls, atIso);
  return { taskId: task.id, ruleId: rule.id, total: task.total };
}

/**
 * 确保任务存在：有该规则未收口（Running/Paused）任务 → 复用（断点续采）；
 * 否则按已存规则建新任务。urls 提供时仅在新建任务时生效（覆盖规则 startUrls）。
 */
export function ensureTask(
  ruleId: string,
  urls?: string[],
  atIso = new Date().toISOString(),
): { taskId: string; created: boolean; total: number } {
  const saved = collectStore.getRule(ruleId);
  if (!saved) {
    throw new Error(`采集规则 ${ruleId} 不存在——先用 zhike_rule_set 保存规则再执行任务`);
  }
  const resumable = collectStore.findResumableTask(ruleId);
  if (resumable) return { taskId: resumable.id, created: false, total: resumable.total };
  const urls2 = urls && urls.length > 0 ? urls : saved.rule.startUrls;
  const { task } = collectStore.createTask(saved.rule, urls2, atIso);
  return { taskId: task.id, created: true, total: task.total };
}

/**
 * 执行任务（断点续采：只跑 pending 项）。
 * 每轮循环检查任务 DB 状态——非 Running（pauseTask 置 Paused）即优雅收口（跨进程暂停）。
 * 结束：有失败项 → Failed；全 ok → Done（Paused 收口则保持 Paused，finished_at 空）。
 */
export async function runTask(taskId: string, deps: CollectDeps): Promise<TaskSummary> {
  const task = collectStore.getTask(taskId);
  if (!task) throw new Error(`采集任务 ${taskId} 不存在`);
  const saved = collectStore.getRule(task.ruleId);
  if (!saved) throw new Error(`采集任务 ${taskId} 的规则 ${task.ruleId} 已不存在`);
  const rule = saved.rule;
  if (runningTasks.has(taskId)) throw new Error(`采集任务 ${taskId} 已在执行中（勿重复触发）`);
  runningTasks.add(taskId);
  let captured = 0;
  let extracted = 0;
  let pagesVisited = 0;
  let paginates = 0;
  let pausedMidRun = false;
  try {
    clearTaskPause(taskId); // 启动即清旧信号（避免上一轮的暂停影响续跑）
    collectStore.setTaskStatus(taskId, 'Running');
    audit(deps, taskId, rule, `任务开始：共 ${task.total} 项，待执行 ${collectStore.listItems(taskId, 'pending').length} 项`);

    const pending = collectStore.listItems(taskId, 'pending');
    for (const item of pending) {
      // 暂停检查（每轮）：pauseTask 置 Paused 后即停止派发，剩余项保持 pending
      const current = collectStore.getTask(taskId);
      if (!current || current.status !== 'Running') break;

      let attemptsThisRun = 0;
      let retried = false;
      let ok = false;
      let lastError = '';
      let urlExtracted = 0;
      let urlInserted = 0;
      let urlPages = 0;
      let urlPaginates = 0;
      let evidenceDataUrl: string | null = null;
      let evidenceError: string | null = null;
      while (true) {
        attemptsThisRun++;
        try {
          const r = await collectOneUrl(taskId, rule, item.url, deps);
          captured += r.inserted;
          extracted += r.extracted;
          pagesVisited += r.pagesVisited;
          paginates += r.paginates;
          urlPages = r.pagesVisited;
          urlPaginates = r.paginates;
          urlExtracted = r.extracted;
          urlInserted = r.inserted;
          evidenceDataUrl = r.evidenceDataUrl;
          evidenceError = r.evidenceError;
          if (r.paused) {
            // v17.3.2：暂停中的当前 URL 标 skipped（不触发自动重试），已采数据保留
            collectStore.markItem(taskId, item.url, 'skipped', item.attempts + attemptsThisRun, '用户暂停，当前条目已采部分保留', deps.clock.now());
            collectStore.refreshTaskProgress(taskId);
            collectStore.addTaskRunStats(taskId, urlExtracted, urlExtracted - urlInserted, urlPages, urlPaginates);
            pausedMidRun = true;
            break;
          }
          ok = true;
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          const cumulative = item.attempts + attemptsThisRun;
          // 失败自动重试一次（且累计 attempts < 3 上限内：首跑 2 次，续跑 1 次）
          if (!retried && cumulative < MAX_CUMULATIVE_ATTEMPTS) {
            retried = true;
            continue;
          }
          break;
        }
      }
      if (pausedMidRun) break; // 暂停已在分支内收口（skipped + 部分统计），不再重复 markItem
      const attempts = item.attempts + attemptsThisRun;
      // v23 原文截图落盘（仅成功路径；保存失败留证为空，不回滚采集结果）
      let evidencePath: string | null = null;
      if (ok && evidenceDataUrl && deps.evidence) {
        try { evidencePath = await deps.evidence.save(taskId, item.seq, evidenceDataUrl); } catch { evidencePath = null; }
      }
      collectStore.markItem(taskId, item.url, ok ? 'ok' : 'failed', attempts, ok ? null : lastError, deps.clock.now(), evidencePath);
      collectStore.refreshTaskProgress(taskId);
      if (ok) collectStore.addTaskRunStats(taskId, urlExtracted, urlExtracted - urlInserted, urlPages, urlPaginates);
      if (ok && evidenceError) audit(deps, taskId, rule, `原文截图跳过：${item.url}（${evidenceError}）`);
      if (!ok) audit(deps, taskId, rule, `条目失败：${item.url}（attempts=${attempts}）${lastError}`);
    }

    // 收口：非暂停路径按失败与否定态；暂停路径保持 Paused（断点续采入口）
    const final = collectStore.getTask(taskId);
    if (final && final.status === 'Running') {
      const status: TaskRow['status'] = final.failed > 0 ? 'Failed' : 'Done';
      collectStore.setTaskStatus(taskId, status, deps.clock.now());
      audit(deps, taskId, rule, `任务收口：${status}，done=${final.done} failed=${final.failed} 本次提取=${extracted} 入库=${captured} 去重跳过=${extracted - captured}`);
    } else if (final) {
      audit(deps, taskId, rule, `任务暂停收口：done=${final.done} failed=${final.failed} 本次提取=${extracted} 入库=${captured} 去重跳过=${extracted - captured}，剩余 pending 项待续采`);
    }
  } finally {
    runningTasks.delete(taskId);
  }
  const t = collectStore.getTask(taskId)!;
  return {
    taskId,
    ruleId: t.ruleId,
    status: t.status,
    total: t.total,
    done: t.done,
    failed: t.failed,
    extracted,
    captured,
    skipped: extracted - captured,
    pagesVisited,
    paginates,
    finishedAt: t.finishedAt,
  };
}

/** 暂停任务：置 Paused（runTask 每轮检查 DB 状态 → 停止派发；pending 项留给续采） */
export function pauseTask(taskId: string): void {
  const task = collectStore.getTask(taskId);
  if (!task) throw new Error(`采集任务 ${taskId} 不存在`);
  if (task.status !== 'Running' && task.status !== 'Pending') {
    throw new Error(`任务已收口（${task.status}），无需暂停`);
  }
  requestTaskPause(taskId); // v17.3：进程内即时信号（不等 DB 轮询窗口）
  collectStore.setTaskStatus(taskId, 'Paused'); // 跨进程信号（stdio 侧可读）
}

/** 任务是否执行中（runTask 单飞锁同源查询；facade taskRetry 预检复用） */
export function isTaskRunning(taskId: string): boolean {
  return runningTasks.has(taskId);
}

/**
 * 重试任务：failed 项重置 pending 后 runTask（断点续采同一任务）。
 * 无失败项 → 不触发运行，返回可读 note。
 */
export async function retryTask(taskId: string, deps: CollectDeps): Promise<{ reset: number; started: boolean; note?: string }> {
  const task = collectStore.getTask(taskId);
  if (!task) throw new Error(`采集任务 ${taskId} 不存在`);
  // 竞态守卫：执行中重试会先把 failed→pending 重置再被运行锁拒绝，重置白做（当轮 pending 列表已快照）
  if (runningTasks.has(taskId)) throw new Error(`采集任务 ${taskId} 正在执行中，收口后再重试`);
  const reset = collectStore.resetFailedItems(taskId);
  if (reset === 0) return { reset: 0, started: false, note: '无失败项可重试' };
  await runTask(taskId, deps);
  return { reset, started: true };
}
