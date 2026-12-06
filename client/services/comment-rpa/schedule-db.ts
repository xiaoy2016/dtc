/**
 * 调度器持久化（v14.0.1）—— rpa_schedules 表（迁移 v11）+ 存取实现
 *
 * 职责边界：本文件只做 SQL（沿用 comment-rpa/db.ts 的"端口实现"纪律）；
 * tick 循环/触发逻辑在 client/services/scheduler/。
 *
 * 表结构（任务拆分 03-v14 §T-14.0.1）：
 *   rpa_schedules(id, name, kind, platform, account_id, cron_expr,
 *                 payload, enabled, last_run_at, next_run_at, created_at, updated_at)
 * - kind：任务类型（'rpa-capture' 采集 / 'daily-report' 日报，v14.1 挂接）
 * - payload：JSON —— rpa-capture 存 RpaJobInput；daily-report 存 { days? }
 * - next_run_at：调度器每次触发后重算写回；崩溃恢复按此字段补跑
 */
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/connection';
import { registerMigration } from '../db/migrations';
import { parseCron, nextRun } from '../../../packages/comment-rpa/src/index';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

/** 任务类型（与 payload 结构一一对应，新增类型必须同步 scheduler 触发分发） */
export const SCHEDULE_KINDS = ['rpa-capture', 'daily-report'] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

export interface ScheduleRow {
  id: string;
  name: string;
  kind: ScheduleKind;
  platform: string | null;
  accountId: string | null;
  cronExpr: string;
  payload: Record<string, unknown>;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* v11 迁移：调度表                                                     */
/* ------------------------------------------------------------------ */

registerMigration({
  version: 11,
  name: 'rpa-schedules-table',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS rpa_schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'rpa-capture',
        platform TEXT,
        account_id TEXT,
        cron_expr TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rpa_schedules_enabled ON rpa_schedules(enabled, next_run_at);
    `);
  },
});

/* ------------------------------------------------------------------ */
/* 行映射                                                              */
/* ------------------------------------------------------------------ */

function rowToSchedule(r: Record<string, unknown>): ScheduleRow {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(r.payload ?? '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
  } catch { /* 脏数据按空 payload 处理 */ }
  return {
    id: String(r.id),
    name: String(r.name),
    kind: (SCHEDULE_KINDS as readonly string[]).includes(String(r.kind))
      ? (r.kind as ScheduleKind)
      : 'rpa-capture',
    platform: r.platform ? String(r.platform) : null,
    accountId: r.account_id ? String(r.account_id) : null,
    cronExpr: String(r.cron_expr),
    payload,
    enabled: Number(r.enabled) === 1,
    lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

/** cron 合法性 + next_run 计算（本地时区 ISO 字符串）；非法表达式抛错由调用方拦截 */
function computeNextRun(cronExpr: string, fromMs: number): string {
  const next = nextRun(cronExpr, fromMs);
  if (next === null) throw new Error(`cron 表达式在 8 年内无触发时刻：${cronExpr}`);
  return new Date(next).toISOString();
}

/* ------------------------------------------------------------------ */
/* 存取实现                                                            */
/* ------------------------------------------------------------------ */

export const scheduleStore = {
  /** 新建调度（id 自动生成；next_run_at 立即算好） */
  create(input: {
    name: string;
    kind?: ScheduleKind;
    platform?: string | null;
    accountId?: string | null;
    cronExpr: string;
    payload?: Record<string, unknown>;
    enabled?: boolean;
  }): ScheduleRow {
    parseCron(input.cronExpr); // 落库前 fail-fast
    const d: Db = getDb();
    const id = `sched-${randomUUID()}`;
    const now = new Date().toISOString();
    const next = computeNextRun(input.cronExpr, Date.now());
    d.prepare(`
      INSERT INTO rpa_schedules
        (id, name, kind, platform, account_id, cron_expr, payload, enabled, next_run_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.name,
      input.kind ?? 'rpa-capture',
      input.platform ?? null,
      input.accountId ?? null,
      input.cronExpr,
      JSON.stringify(input.payload ?? {}),
      input.enabled === false ? 0 : 1,
      next,
      now,
      now,
    );
    return scheduleStore.get(id)!;
  },

  /** 更新调度（id 之外的任意字段组合）；cron 变更时重算 next_run_at */
  update(id: string, patch: Partial<Omit<ScheduleRow, 'id' | 'createdAt' | 'updatedAt'>>): ScheduleRow {
    const d: Db = getDb();
    const cur = scheduleStore.get(id);
    if (!cur) throw new Error(`调度 ${id} 不存在`);
    if (patch.cronExpr !== undefined) parseCron(patch.cronExpr); // fail-fast
    const merged = { ...cur, ...patch };
    const next = computeNextRun(merged.cronExpr, Date.now());
    d.prepare(`
      UPDATE rpa_schedules SET
        name = ?, kind = ?, platform = ?, account_id = ?, cron_expr = ?, payload = ?,
        enabled = ?, next_run_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      merged.name,
      merged.kind,
      merged.platform,
      merged.accountId,
      merged.cronExpr,
      JSON.stringify(merged.payload ?? {}),
      merged.enabled ? 1 : 0,
      next,
      new Date().toISOString(),
      id,
    );
    return scheduleStore.get(id)!;
  },

  /** 触发后写回（last_run_at = 实际触发时刻，next_run_at = cron 下一次） */
  markTriggered(id: string, triggeredAtIso: string, nextRunIso: string): void {
    const d: Db = getDb();
    d.prepare('UPDATE rpa_schedules SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
      .run(triggeredAtIso, nextRunIso, new Date().toISOString(), id);
  },

  /** 启停（toggle 工具直通；不改 next_run_at —— 恢复启用时由调度器补算） */
  setEnabled(id: string, enabled: boolean): ScheduleRow {
    const d: Db = getDb();
    const r = d.prepare('UPDATE rpa_schedules SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, new Date().toISOString(), id);
    if (r.changes === 0) throw new Error(`调度 ${id} 不存在`);
    return scheduleStore.get(id)!;
  },

  /** 删除 */
  remove(id: string): boolean {
    const d: Db = getDb();
    return d.prepare('DELETE FROM rpa_schedules WHERE id = ?').run(id).changes > 0;
  },

  get(id: string): ScheduleRow | null {
    const d: Db = getDb();
    const row = d.prepare('SELECT * FROM rpa_schedules WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToSchedule(row) : null;
  },

  list(): ScheduleRow[] {
    const d: Db = getDb();
    const rows = d.prepare('SELECT * FROM rpa_schedules ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map(rowToSchedule);
  },

  /** 到期待触发集合（enabled 且 next_run_at <= nowIso）——tick 与崩溃恢复共用 */
  due(nowIso: string): ScheduleRow[] {
    const d: Db = getDb();
    const rows = d.prepare(
      'SELECT * FROM rpa_schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC',
    ).all(nowIso) as Array<Record<string, unknown>>;
    return rows.map(rowToSchedule);
  },

  /** 修复脏行：next_run_at 为空的启用行按当前时间重算（含 toggle 恢复启用的行） */
  repairMissingNextRun(): number {
    const d: Db = getDb();
    const rows = d.prepare(
      "SELECT id, cron_expr FROM rpa_schedules WHERE enabled = 1 AND (next_run_at IS NULL OR next_run_at = '')",
    ).all() as Array<{ id: string; cron_expr: string }>;
    let fixed = 0;
    for (const r of rows) {
      try {
        d.prepare('UPDATE rpa_schedules SET next_run_at = ?, updated_at = ? WHERE id = ?')
          .run(computeNextRun(r.cron_expr, Date.now()), new Date().toISOString(), r.id);
        fixed++;
      } catch { /* cron 非法的行保持待修复，tick 的 due 不会选中它 */ }
    }
    return fixed;
  },
};
