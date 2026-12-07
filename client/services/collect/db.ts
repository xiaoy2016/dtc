/**
 * 采集引擎 —— 数据持久化（迁移 v14，沿用 comment-rpa/db.ts 的"端口实现"纪律）
 *
 * 四张表（docs/archive/05-扩展采集引擎MVP.md §四.4）：
 *   capture_rules  采集规则（版本化：同 id upsert → version+1，审计留痕）
 *   capture_tasks  采集任务（Running|Paused|Done|Failed + 进度计数）
 *   task_items     任务条目（每起始 URL 一行，pending|ok|failed|skipped —— 断点续采依据）
 *   dataset        采集记录（dedup_key UNIQUE，ON CONFLICT 忽略 = 内容去重入库）
 *
 * 解耦纪律：本文件只负责 SQL；任务编排逻辑在 engine.ts（DI 纯逻辑）。
 */
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/connection';
import { registerMigration } from '../db/migrations';
import { parseFollowUpStrategy } from '../../shared/followup-strategy';
import type { FollowUpStrategy } from '../../shared/contract';
import type { CollectRule } from '../../../packages/collect/src/rule-contract';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

/* ------------------------------------------------------------------ */
/* v14 迁移：采集引擎四张表                                              */
/* ------------------------------------------------------------------ */

registerMigration({
  version: 14,
  name: 'collect-tables',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS capture_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        rule_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS capture_tasks (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pending',
        total INTEGER NOT NULL DEFAULT 0,
        done INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_capture_tasks_rule ON capture_tasks(rule_id, status);

      CREATE TABLE IF NOT EXISTS task_items (
        task_id TEXT NOT NULL,
        url TEXT NOT NULL,
        seq INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        captured_at TEXT,
        PRIMARY KEY (task_id, url)
      );
      CREATE INDEX IF NOT EXISTS idx_task_items_status ON task_items(task_id, status);

      CREATE TABLE IF NOT EXISTS dataset (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        url TEXT NOT NULL,
        record_json TEXT NOT NULL,
        dedup_key TEXT NOT NULL UNIQUE,
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dataset_task ON dataset(task_id);
    `);
  },
});

/* ------------------------------------------------------------------ */
/* v15 迁移：任务运行统计列（P10 —— Done+0 条入库可区分「没采到」vs「全被去重」） */
/* ------------------------------------------------------------------ */

registerMigration({
  version: 15,
  name: 'capture-task-run-stats',
  up: (d) => {
    const hasTable = (name: string) =>
      d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
    if (!hasTable('capture_tasks')) return;
    const cols = (d.prepare('PRAGMA table_info(capture_tasks)').all() as Array<{ name: string }>).map((c) => c.name);
    // collected=累计提取条数（去重前）；skipped=累计去重跳过条数（任务级累计，逐 URL 收口时累加）
    if (!cols.includes('collected')) {
      d.exec('ALTER TABLE capture_tasks ADD COLUMN collected INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.includes('skipped')) {
      d.exec('ALTER TABLE capture_tasks ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0');
    }
  },
});

/* ------------------------------------------------------------------ */
/* 行映射                                                              */
/* ------------------------------------------------------------------ */

export interface RuleRow {
  id: string;
  name: string;
  version: number;
  rule: CollectRule;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRow {
  id: string;
  ruleId: string;
  status: 'Pending' | 'Running' | 'Paused' | 'Done' | 'Failed';
  total: number;
  done: number;
  failed: number;
  /** 累计提取条数（去重前，v15+） */
  collected: number;
  /** 累计去重跳过条数（v15+；Done + 0 条入库时区分「没采到」vs「全被去重」） */
  skipped: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface TaskItemRow {
  taskId: string;
  url: string;
  seq: number;
  status: 'pending' | 'ok' | 'failed' | 'skipped';
  attempts: number;
  error: string | null;
  capturedAt: string | null;
}

export interface DatasetRow {
  id: string;
  taskId: string;
  ruleId: string;
  url: string;
  record: Record<string, unknown>;
  dedupKey: string;
  capturedAt: string;
}

/** dataset 插入行（record 预序列化为 JSON，由 engine 侧用 ruleDedupKey 产出 dedupKey） */
export interface DatasetInsertRow {
  id: string;
  taskId: string;
  ruleId: string;
  url: string;
  recordJson: string;
  dedupKey: string;
  capturedAt: string;
}

function rowToRule(r: Record<string, unknown>): RuleRow {
  let rule: CollectRule;
  try {
    rule = JSON.parse(String(r.rule_json)) as CollectRule;
  } catch {
    rule = { id: String(r.id), name: String(r.name), version: 1, updatedAt: '', startUrls: [], fields: [] };
  }
  return {
    id: String(r.id),
    name: String(r.name),
    version: Number(r.version) || 1,
    rule,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function rowToTask(r: Record<string, unknown>): TaskRow {
  const status = String(r.status);
  return {
    id: String(r.id),
    ruleId: String(r.rule_id),
    status: (['Pending', 'Running', 'Paused', 'Done', 'Failed'].includes(status) ? status : 'Pending') as TaskRow['status'],
    total: Number(r.total) || 0,
    done: Number(r.done) || 0,
    failed: Number(r.failed) || 0,
    collected: Number(r.collected) || 0,
    skipped: Number(r.skipped) || 0,
    createdAt: String(r.created_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  };
}

function rowToItem(r: Record<string, unknown>): TaskItemRow {
  return {
    taskId: String(r.task_id),
    url: String(r.url),
    seq: Number(r.seq) || 0,
    status: String(r.status) as TaskItemRow['status'],
    attempts: Number(r.attempts) || 0,
    error: r.error ? String(r.error) : null,
    capturedAt: r.captured_at ? String(r.captured_at) : null,
  };
}

function rowToDataset(r: Record<string, unknown>): DatasetRow {
  let record: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(r.record_json));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record = parsed;
  } catch { /* 脏数据按空记录 */ }
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    ruleId: String(r.rule_id),
    url: String(r.url),
    record,
    dedupKey: String(r.dedup_key),
    capturedAt: String(r.captured_at),
  };
}

/* ------------------------------------------------------------------ */
/* 存取实现                                                            */
/* ------------------------------------------------------------------ */

export const collectStore = {
  /* ---------- 规则（版本化 upsert） ---------- */

  /** 同 id upsert → version+1（审计留痕）；新 id → version 1 */
  saveRule(rule: CollectRule, atIso: string): RuleRow {
    const d: Db = getDb();
    const existing = d.prepare('SELECT version FROM capture_rules WHERE id = ?').get(rule.id) as
      | { version: number }
      | undefined;
    const version = existing ? Number(existing.version) + 1 : 1;
    const json = JSON.stringify({ ...rule, version });
    d.prepare(`
      INSERT INTO capture_rules (id, name, version, rule_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        version = excluded.version,
        rule_json = excluded.rule_json,
        updated_at = excluded.updated_at
    `).run(rule.id, rule.name, version, json, atIso, atIso);
    return { id: rule.id, name: rule.name, version, rule: { ...rule, version }, createdAt: atIso, updatedAt: atIso };
  },

  getRule(id: string): RuleRow | null {
    const d: Db = getDb();
    const row = d.prepare('SELECT * FROM capture_rules WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToRule(row) : null;
  },

  listRules(): RuleRow[] {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM capture_rules ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map(rowToRule);
  },

  /* ---------- 任务 ---------- */

  /** 建任务 + 条目（URL 去重保序；status Pending，断点续采从 pending 项起跑） */
  createTask(rule: CollectRule, urls: string[], atIso: string): { task: TaskRow; items: TaskItemRow[] } {
    const d: Db = getDb();
    const taskId = `task-${randomUUID()}`;
    const seen = new Set<string>();
    const items: Array<{ url: string; seq: number }> = [];
    for (const url of urls) {
      const normalized = (() => {
        try { return new URL(url).toString(); } catch { return url; }
      })();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      items.push({ url: normalized, seq: items.length });
    }
    const tx = d.transaction(() => {
      d.prepare(`
        INSERT INTO capture_tasks (id, rule_id, status, total, done, failed, created_at)
        VALUES (?, ?, 'Pending', ?, 0, 0, ?)
      `).run(taskId, rule.id, items.length, atIso);
      const ins = d.prepare(`
        INSERT INTO task_items (task_id, url, seq, status, attempts) VALUES (?, ?, ?, 'pending', 0)
      `);
      for (const it of items) ins.run(taskId, it.url, it.seq);
    });
    tx();
    const task = collectStore.getTask(taskId)!;
    return { task, items: collectStore.listItems(taskId) };
  },

  getTask(id: string): TaskRow | null {
    const d: Db = getDb();
    const row = d.prepare('SELECT * FROM capture_tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToTask(row) : null;
  },

  /** 指定规则的未收口任务（Running/Paused —— 断点续采的复用候选），新任务在前 */
  findResumableTask(ruleId: string): TaskRow | null {
    const d: Db = getDb();
    const row = d.prepare(`
      SELECT * FROM capture_tasks WHERE rule_id = ? AND status IN ('Running', 'Paused')
      ORDER BY created_at DESC LIMIT 1
    `).get(ruleId) as Record<string, unknown> | undefined;
    return row ? rowToTask(row) : null;
  },

  listTasks(limit = 50): TaskRow[] {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM capture_tasks ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(Math.max(limit, 1), 200)) as Array<Record<string, unknown>>;
    return rows.map(rowToTask);
  },

  setTaskStatus(id: string, status: TaskRow['status'], finishedAtIso?: string): void {
    const d: Db = getDb();
    d.prepare('UPDATE capture_tasks SET status = ?, finished_at = COALESCE(?, finished_at) WHERE id = ?')
      .run(status, finishedAtIso ?? null, id);
  },

  /** 进度计数刷新（done/failed 从 task_items 实算 —— 单一事实源） */
  refreshTaskProgress(id: string): void {
    const d: Db = getDb();
    d.prepare(`
      UPDATE capture_tasks SET
        done = (SELECT COUNT(*) FROM task_items WHERE task_id = ? AND status = 'ok'),
        failed = (SELECT COUNT(*) FROM task_items WHERE task_id = ? AND status = 'failed')
      WHERE id = ?
    `).run(id, id, id);
  },

  /** 本次运行统计累计（v15：collected=提取条数（去重前），skipped=去重跳过条数 —— 逐 URL 收口时累加） */
  addTaskRunStats(id: string, collected: number, skipped: number): void {
    const d: Db = getDb();
    d.prepare('UPDATE capture_tasks SET collected = collected + ?, skipped = skipped + ? WHERE id = ?')
      .run(collected, skipped, id);
  },

  /* ---------- 条目 ---------- */

  listItems(taskId: string, status?: TaskItemRow['status']): TaskItemRow[] {
    const d: Db = getDb();
    const rows = (status
      ? d.prepare('SELECT * FROM task_items WHERE task_id = ? AND status = ? ORDER BY seq ASC').all(taskId, status)
      : d.prepare('SELECT * FROM task_items WHERE task_id = ? ORDER BY seq ASC').all(taskId)) as Array<Record<string, unknown>>;
    return rows.map(rowToItem);
  },

  markItem(taskId: string, url: string, status: TaskItemRow['status'], attempts: number, error: string | null, atIso: string): void {
    const d: Db = getDb();
    d.prepare(`
      UPDATE task_items SET status = ?, attempts = ?, error = ?, captured_at = ?
      WHERE task_id = ? AND url = ?
    `).run(status, attempts, error, status === 'ok' ? atIso : null, taskId, url);
  },

  /** 手动重试：failed 项 → pending（error 清空，attempts 留痕），返回重置条数 */
  resetFailedItems(taskId: string): number {
    const d: Db = getDb();
    return d.prepare(`
      UPDATE task_items SET status = 'pending', error = NULL
      WHERE task_id = ? AND status = 'failed'
    `).run(taskId).changes;
  },

  /* ---------- 采集记录（去重入库） ---------- */

  /** ON CONFLICT(dedup_key) DO NOTHING —— 同内容跨页/跨批次去重，返回新插入条数 */
  insertRecords(rows: DatasetInsertRow[]): number {
    if (rows.length === 0) return 0;
    const d: Db = getDb();
    const ins = d.prepare(`
      INSERT INTO dataset (id, task_id, rule_id, url, record_json, dedup_key, captured_at)
      VALUES (@id, @taskId, @ruleId, @url, @recordJson, @dedupKey, @capturedAt)
      ON CONFLICT(dedup_key) DO NOTHING
    `);
    let inserted = 0;
    const tx = d.transaction((rs: DatasetInsertRow[]) => {
      for (const r of rs) {
        inserted += ins.run(r as never).changes;
      }
    });
    tx(rows);
    return inserted;
  },

  listDataset(query: { taskId?: string; limit?: number } = {}): DatasetRow[] {
    const d: Db = getDb();
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 2000);
    const rows = (query.taskId
      ? d.prepare('SELECT * FROM dataset WHERE task_id = ? ORDER BY captured_at DESC LIMIT ?').all(query.taskId, limit)
      : d.prepare('SELECT * FROM dataset ORDER BY captured_at DESC LIMIT ?').all(limit)) as Array<Record<string, unknown>>;
    return rows.map(rowToDataset);
  },

  getDataset(id: string): DatasetRow | null {
    const d: Db = getDb();
    const row = d.prepare('SELECT * FROM dataset WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToDataset(row) : null;
  },

  /** 按 URL 匹配（溯源统一口径：评论线索 contentRef = 采集页 URL） */
  listDatasetByUrl(url: string): DatasetRow[] {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM dataset WHERE url = ? ORDER BY captured_at DESC').all(url) as Array<Record<string, unknown>>;
    return rows.map(rowToDataset);
  },

  /* ---------- 全链溯源（zhike_trace：线索/数据 → 任务 → 规则版本 → 审计） ---------- */

  trace(input: TraceInput): TraceResult {
    const provided = [input.leadId, input.taskId, input.datasetId].filter((v) => typeof v === 'string' && v.trim());
    if (provided.length !== 1) throw new Error('leadId / taskId / datasetId 三选一，且只能提供一个');
    if (input.taskId?.trim()) return traceByTask(input.taskId.trim());
    if (input.datasetId?.trim()) return traceByDataset(input.datasetId.trim());
    return traceByLead(input.leadId!.trim());
  },
};

/* ------------------------------------------------------------------ */
/* 溯源实现（模块级纯查询；与 collectStore 分离便于单独测试）              */
/* ------------------------------------------------------------------ */

/** 溯源入口：CRM 线索 id / 评论线索 id（leadId）、采集任务 id（taskId）、采集记录 id（datasetId）三选一 */
export interface TraceInput {
  leadId?: string;
  taskId?: string;
  datasetId?: string;
}

export interface TraceAuditRow {
  id: string;
  runId: string;
  at: string;
  event: string;
  platform: string;
  scriptVersion: string;
  detail: string;
}

/** 一条采集任务链：任务行 + 规则版本 + 条目明细 + 该任务入库记录数 */
export interface TraceChain {
  task: TaskRow;
  rule: { id: string; name: string; version: number; startUrls: string[]; updatedAt: string } | null;
  items: TaskItemRow[];
  datasetCount: number;
}

export interface TraceResult {
  entry: 'lead' | 'task' | 'dataset';
  found: boolean;
  /** 采集通道判定：extension-engine=扩展引擎（dataset 链）/ rpa-or-api=RPA·API 通道（capture_run 链）/ unknown */
  channel: 'extension-engine' | 'rpa-or-api' | 'unknown';
  note?: string;
  commentLeads: Array<{
    id: string; platform: string; contentRef: string; sourceType: string; authorName: string;
    commentText: string; stage: string; intentScore: number; importedLeadId: string | null;
    followUpStrategy?: FollowUpStrategy | null;
    firstSeenAt: string; lastSeenAt: string;
  }>;
  crmLead: { id: string; name: string; source: string; status: string; grade: string; createdAt: string } | null;
  /** 命中的采集记录（扩展通道：url 与评论线索 contentRef 同口径匹配） */
  datasetRows: Array<{ id: string; taskId: string; ruleId: string; url: string; record: Record<string, unknown>; capturedAt: string }>;
  /** 命中的采集作业（RPA/API 通道：capture_content.content_ref → capture_run） */
  captureRun: { id: string; platform: string; keywordSummary: string | null; status: string; collected: number; startedAt: string; finishedAt: string | null } | null;
  chains: TraceChain[];
  audit: TraceAuditRow[];
}

function auditByRunIds(runIds: string[]): TraceAuditRow[] {
  if (runIds.length === 0) return [];
  const d: Db = getDb();
  const uniq = [...new Set(runIds.filter(Boolean))];
  const placeholders = uniq.map(() => '?').join(', ');
  const rows = d.prepare(
    `SELECT * FROM rpa_audit_log WHERE run_id IN (${placeholders}) ORDER BY at ASC`,
  ).all(...uniq) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    runId: String(r.run_id),
    at: String(r.at),
    event: String(r.event),
    platform: String(r.platform ?? ''),
    scriptVersion: String(r.script_version ?? ''),
    detail: String(r.detail ?? ''),
  }));
}

function traceChainForTask(taskId: string): TraceChain | null {
  const task = collectStore.getTask(taskId);
  if (!task) return null;
  const rule = collectStore.getRule(task.ruleId);
  return {
    task,
    rule: rule ? { id: rule.id, name: rule.name, version: rule.version, startUrls: rule.rule.startUrls, updatedAt: rule.updatedAt } : null,
    items: collectStore.listItems(taskId),
    datasetCount: countDatasetByTask(taskId),
  };
}

function countDatasetByTask(taskId: string): number {
  const d: Db = getDb();
  const row = d.prepare('SELECT COUNT(*) AS c FROM dataset WHERE task_id = ?').get(taskId) as { c: number };
  return Number(row.c) || 0;
}

/** leadId 入口：CRM 线索 → comment_leads（imported_lead_id 反查）→ dataset/capture_run → 任务 → 规则 → 审计 */
function traceByLead(leadId: string): TraceResult {
  const d: Db = getDb();
  let crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?')
    .get(leadId) as Record<string, unknown> | undefined;
  let cls = d.prepare('SELECT * FROM comment_leads WHERE imported_lead_id = ? ORDER BY last_seen_at DESC')
    .all(leadId) as Array<Record<string, unknown>>;
  // leadId 也可能是评论线索 id 直查（或 CRM 线索不存在时兜底反查其来源）
  if (cls.length === 0) {
    const direct = d.prepare('SELECT * FROM comment_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
    if (direct) {
      cls = [direct];
      if (!crm && direct.imported_lead_id) {
        crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?')
          .get(String(direct.imported_lead_id)) as Record<string, unknown> | undefined;
      }
    }
  }

  const commentLeads = cls.map((c) => ({
    id: String(c.id),
    platform: String(c.platform),
    contentRef: String(c.content_ref ?? ''),
    sourceType: String(c.source_type ?? ''),
    authorName: String(c.author_name ?? ''),
    commentText: String(c.comment_text ?? ''),
    stage: String(c.stage ?? ''),
    intentScore: Number(c.intent_score) || 0,
    importedLeadId: c.imported_lead_id ? String(c.imported_lead_id) : null,
    /** v17.6 跟进策略（溯源项内展开查看；宽松解析不阻塞 trace） */
    followUpStrategy: parseFollowUpStrategy(c.follow_up_strategy),
    /** 行级 dataset 溯源（v16+，P14）：非空时 trace 精确回填该记录行 */
    datasetId: c.dataset_id ? String(c.dataset_id) : null,
    firstSeenAt: String(c.first_seen_at ?? ''),
    lastSeenAt: String(c.last_seen_at ?? ''),
  }));

  // 两条采集链并行追溯：①扩展引擎（dataset.url = contentRef 统一口径）②RPA/API（capture_content → capture_run）
  // P14：评论线索带行级 datasetId 时优先精确回填该行（旧行为按 URL 全量，同页全部评论混入）
  const datasetRows: TraceResult['datasetRows'] = [];
  const taskIds: string[] = [];
  const runIds: string[] = [];
  let captureRun: TraceResult['captureRun'] = null;
  for (const cl of commentLeads) {
    // P14：行级 datasetId 优先精确回填；命中即不再按 URL 全量（同页其它评论不混入），未命中才回退
    if (cl.datasetId) {
      const exact = collectStore.getDataset(cl.datasetId);
      if (exact) {
        datasetRows.push({ id: exact.id, taskId: exact.taskId, ruleId: exact.ruleId, url: exact.url, record: exact.record, capturedAt: exact.capturedAt });
        taskIds.push(exact.taskId);
        continue;
      }
    }
    if (!cl.contentRef) continue;
    for (const r of collectStore.listDatasetByUrl(cl.contentRef)) {
      if (datasetRows.some((row) => row.id === r.id)) continue; // 已回填（其他线索的精确行），去重
      datasetRows.push({ id: r.id, taskId: r.taskId, ruleId: r.ruleId, url: r.url, record: r.record, capturedAt: r.capturedAt });
      taskIds.push(r.taskId);
    }
    const cc = d.prepare('SELECT run_id FROM capture_content WHERE content_ref = ? LIMIT 1').get(cl.contentRef) as
      | { run_id: string }
      | undefined;
    if (cc) {
      runIds.push(String(cc.run_id));
      if (!captureRun) {
        const run = d.prepare('SELECT * FROM capture_run WHERE id = ?').get(String(cc.run_id)) as Record<string, unknown> | undefined;
        if (run) {
          captureRun = {
            id: String(run.id),
            platform: String(run.platform),
            keywordSummary: run.keyword_summary ? String(run.keyword_summary) : null,
            status: String(run.status),
            collected: Number(run.collected) || 0,
            startedAt: String(run.started_at ?? ''),
            finishedAt: run.finished_at ? String(run.finished_at) : null,
          };
        }
      }
    }
  }

  // WorkBuddy 直写线索（create_lead + sourceRef / write_comment_leads）：trace 审计反解 sourceTaskId/sourceDatasetId → 任务链
  const traceRows = d.prepare(`SELECT detail FROM rpa_audit_log WHERE run_id = ? AND event = 'trace' ORDER BY at ASC`)
    .all(leadId) as Array<{ detail?: unknown }>;
  const datasetIdCandidates: string[] = [];
  for (const row of traceRows) {
    const detail = String(row.detail ?? '');
    const t = detail.match(/taskId=([\w-]+)/);
    if (t) taskIds.push(t[1]);
    const ds = detail.match(/datasetId=([\w-]+)/);
    if (ds) datasetIdCandidates.push(ds[1]);
  }
  for (const dsId of datasetIdCandidates) {
    if (datasetRows.some((r) => r.id === dsId)) continue;
    const dsRow = collectStore.getDataset(dsId);
    if (dsRow) {
      taskIds.push(dsRow.taskId);
      datasetRows.push({
        id: dsRow.id, taskId: dsRow.taskId, ruleId: dsRow.ruleId, url: dsRow.url,
        record: dsRow.record, capturedAt: dsRow.capturedAt,
      });
    }
  }

  const chains = [...new Set(taskIds)]
    .map((id) => traceChainForTask(id))
    .filter((c): c is TraceChain => c !== null);

  const channel: TraceResult['channel'] = datasetRows.length > 0 || chains.length > 0
    ? 'extension-engine'
    : captureRun
      ? 'rpa-or-api'
      : 'unknown';
  const found = commentLeads.length > 0 || !!crm;
  return {
    entry: 'lead',
    found,
    channel,
    note: found ? undefined : `未找到 ${leadId} 对应的线索或采集痕迹`,
    commentLeads,
    crmLead: crm ? {
      id: String(crm.id),
      name: String(crm.name ?? ''),
      source: String(crm.source ?? ''),
      status: String(crm.status ?? ''),
      grade: String(crm.grade ?? ''),
      createdAt: String(crm.created_at ?? ''),
    } : null,
    datasetRows,
    captureRun,
    chains,
    // 审计串联：入口 id + CRM 线索 id（转换 trace 事件）+ 任务/作业 run id
    audit: auditByRunIds([leadId, ...commentLeads.map((c) => c.importedLeadId ?? ''), ...taskIds, ...runIds]),
  };
}

/** taskId 入口：任务 → 规则版本 → 条目 → 数据集统计 → 审计（datasetRows 回填任务入库记录行，P11） */
function traceByTask(taskId: string): TraceResult {
  const chain = traceChainForTask(taskId);
  if (!chain) throw new Error(`采集任务 ${taskId} 不存在`);
  return {
    entry: 'task',
    found: true,
    channel: chain.datasetCount > 0 ? 'extension-engine' : 'unknown',
    commentLeads: [],
    crmLead: null,
    datasetRows: collectStore.listDataset({ taskId, limit: 2000 }).map((r) => ({
      id: r.id, taskId: r.taskId, ruleId: r.ruleId, url: r.url, record: r.record, capturedAt: r.capturedAt,
    })),
    captureRun: null,
    chains: [chain],
    audit: auditByRunIds([taskId]),
  };
}

/** datasetId 入口：采集记录 → 任务 → 规则版本 → 审计 */
function traceByDataset(datasetId: string): TraceResult {
  const row = collectStore.getDataset(datasetId);
  if (!row) throw new Error(`采集记录 ${datasetId} 不存在`);
  const chain = traceChainForTask(row.taskId);
  return {
    entry: 'dataset',
    found: true,
    channel: 'extension-engine',
    commentLeads: [],
    crmLead: null,
    datasetRows: [{ id: row.id, taskId: row.taskId, ruleId: row.ruleId, url: row.url, record: row.record, capturedAt: row.capturedAt }],
    captureRun: null,
    chains: chain ? [chain] : [],
    audit: auditByRunIds([row.taskId]),
  };
}
