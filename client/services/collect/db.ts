/**
 * 采集引擎 —— 数据持久化（迁移 v14，沿用 comment-rpa/db.ts 的"端口实现"纪律）
 *
 * 四张表（docs/工作流/05-扩展采集引擎MVP.md §四.4）：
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
};
