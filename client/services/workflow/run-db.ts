/**
 * 工作流执行持久化（v15.1.1）—— workflow_runs / workflow_steps 表（迁移 v12）+ 存取实现
 *
 * 职责边界：本文件只做 SQL（沿用 schedule-db.ts 的迁移/存取纪律）；
 * 编排与 handler 装配在 client/services/workflow/executor.ts + registry.ts。
 *
 * 表结构（任务拆分 03-v15 §T-15.1.1）：
 *   workflow_runs(id, workflow_id, workflow_version, status, input_json, result_json,
 *                 triggered_by, error, started_at, finished_at, created_at, updated_at)
 *   - status：pending → running → done | failed | aborted | paused
 *   - result_json：收口 WorkflowRunResult 全文（outputs/outputs 明细/恢复点）
 *   - triggered_by：desktop | mcp | scheduler（来源观测，PRD Task Center 的 Source 列）
 *   workflow_steps(run_id, seq, step_id, step_type, status, attempts, output_json, error,
 *                  started_at, finished_at)——主键 (run_id, seq)，执行过程中逐步 upsert
 */
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/connection';
import { registerMigration } from '../db/migrations';
import type { WorkflowRunResult, WorkflowStepUpdate } from '../../../packages/workflow-engine/src';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

export const WORKFLOW_RUN_STATUSES = ['pending', 'running', 'done', 'failed', 'aborted', 'paused'] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export interface WorkflowRunRow {
  id: string;
  workflowId: string;
  workflowVersion: string;
  status: WorkflowRunStatus;
  inputs: Record<string, unknown>;
  result: WorkflowRunResult | null;
  triggeredBy: string;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* v12 迁移：工作流执行表                                               */
/* ------------------------------------------------------------------ */

registerMigration({
  version: 12,
  name: 'workflow-runs-tables',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        workflow_version TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        input_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        triggered_by TEXT NOT NULL DEFAULT 'desktop',
        error TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_steps (
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        step_id TEXT NOT NULL,
        step_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        output_json TEXT,
        error TEXT,
        started_at TEXT,
        finished_at TEXT,
        PRIMARY KEY (run_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf ON workflow_runs(workflow_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_workflow_steps_run ON workflow_steps(run_id);
    `);
  },
});

/* ------------------------------------------------------------------ */
/* 行映射                                                              */
/* ------------------------------------------------------------------ */

function parseJsonField(raw: unknown): Record<string, unknown> {
  try {
    const p = JSON.parse(String(raw ?? '{}'));
    if (p && typeof p === 'object' && !Array.isArray(p)) return p;
  } catch { /* 脏数据按空对象处理 */ }
  return {};
}

function rowToRun(r: Record<string, unknown>): WorkflowRunRow {
  let result: WorkflowRunResult | null = null;
  if (r.result_json) {
    try { result = JSON.parse(String(r.result_json)) as WorkflowRunResult; } catch { /* 脏数据置空 */ }
  }
  return {
    id: String(r.id),
    workflowId: String(r.workflow_id),
    workflowVersion: String(r.workflow_version),
    status: r.status as WorkflowRunStatus,
    inputs: parseJsonField(r.input_json),
    result,
    triggeredBy: String(r.triggered_by ?? 'desktop'),
    error: r.error ? String(r.error) : null,
    startedAt: r.started_at ? String(r.started_at) : null,
    finishedAt: r.finished_at ? String(r.finished_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

/* ------------------------------------------------------------------ */
/* 存取实现                                                            */
/* ------------------------------------------------------------------ */

export const workflowRunStore = {
  /** 新建运行（status=pending；执行器立即置 running） */
  create(input: {
    runId: string;
    workflowId: string;
    workflowVersion: string;
    inputs: Record<string, unknown>;
    triggeredBy?: string;
  }): void {
    const d: Db = getDb();
    const now = new Date().toISOString();
    d.prepare(`
      INSERT INTO workflow_runs
        (id, workflow_id, workflow_version, status, input_json, triggered_by, created_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)
    `).run(input.runId, input.workflowId, input.workflowVersion, JSON.stringify(input.inputs ?? {}), input.triggeredBy ?? 'desktop', now, now);
  },

  /** 状态迁移（执行器收口 / 恢复续跑时调用；result_json 可选全文） */
  setStatus(id: string, status: WorkflowRunStatus, patch: { result?: WorkflowRunResult; error?: string; startedAt?: string; finishedAt?: string } = {}): void {
    const d: Db = getDb();
    d.prepare(`
      UPDATE workflow_runs SET
        status = ?,
        result_json = COALESCE(?, result_json),
        error = COALESCE(?, error),
        started_at = COALESCE(?, started_at),
        finished_at = COALESCE(?, finished_at),
        updated_at = ?
      WHERE id = ?
    `).run(
      status,
      patch.result ? JSON.stringify(patch.result) : null,
      patch.error ?? null,
      patch.startedAt ?? null,
      patch.finishedAt ?? null,
      new Date().toISOString(),
      id,
    );
  },

  /** 单步 upsert（onStepStatus 钩子逐次写；同 seq 覆盖为最新状态） */
  saveStep(runId: string, u: WorkflowStepUpdate): void {
    const d: Db = getDb();
    d.prepare(`
      INSERT INTO workflow_steps
        (run_id, seq, step_id, step_type, status, attempts, output_json, error, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, seq) DO UPDATE SET
        status = excluded.status,
        attempts = excluded.attempts,
        output_json = excluded.output_json,
        error = excluded.error,
        finished_at = excluded.finished_at
    `).run(
      runId, u.seq, u.stepId, u.type, u.status, u.attempts,
      u.output !== undefined ? JSON.stringify(u.output) : null,
      u.error ?? null,
      u.startedAt,
      u.finishedAt ?? null,
    );
  },

  get(id: string): WorkflowRunRow | null {
    const d: Db = getDb();
    const row = d.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToRun(row) : null;
  },

  list(limit = 50): WorkflowRunRow[] {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
    return rows.map(rowToRun);
  },

  /** 单次运行的步骤明细（按 seq 升序） */
  stepsForRun(runId: string): Array<WorkflowStepUpdate> {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM workflow_steps WHERE run_id = ? ORDER BY seq ASC').all(runId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      let output: unknown;
      if (r.output_json) {
        try { output = JSON.parse(String(r.output_json)); } catch { /* 脏数据置空 */ }
      }
      return {
        seq: Number(r.seq),
        stepId: String(r.step_id),
        type: String(r.step_type) as WorkflowStepUpdate['type'],
        status: String(r.status) as WorkflowStepUpdate['status'],
        attempts: Number(r.attempts) || 0,
        ...(output !== undefined ? { output: output as WorkflowStepUpdate['output'] } : {}),
        ...(r.error ? { error: String(r.error) } : {}),
        startedAt: String(r.started_at ?? ''),
        ...(r.finished_at ? { finishedAt: String(r.finished_at) } : {}),
      };
    });
  },
};
