/**
 * 审计持久化（rpaAudit）—— collect 引擎与 MCP 溯源共用的 append-only 审计端口。
 *
 * v20 主流程清理后：旧 RPA 前台的 captureStore / listRuns / facade / IPC 已删除，
 * 本文件只保留历史迁移（v9 建表，供新库迁移链完整）与 rpaAudit 实现。
 * rpa_audit_log 名字带旧域前缀，但被 collect 引擎溯源（zhike_trace）活跃使用，不可删。
 */
import { getDb } from '../sqlite/connection';
import { registerMigration } from '../sqlite/migrations';
import type { RpaAuditEntry } from '../../shared/contract/rpa-audit';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

/* ------------------------------------------------------------------ */
/* v9 迁移：建三张 RPA 表                                               */
/* ------------------------------------------------------------------ */
registerMigration({
  version: 9,
  name: 'comment-rpa-tables',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS capture_run (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        account_id TEXT,
        keyword_summary TEXT,
        script_version TEXT NOT NULL,
        status TEXT NOT NULL,
        collected INTEGER NOT NULL DEFAULT 0,
        grade_high INTEGER NOT NULL DEFAULT 0,
        grade_medium INTEGER NOT NULL DEFAULT 0,
        grade_low INTEGER NOT NULL DEFAULT 0,
        grade_irrelevant INTEGER NOT NULL DEFAULT 0,
        errors TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_capture_run_platform ON capture_run(platform);

      CREATE TABLE IF NOT EXISTS comment_capture (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        account_id TEXT,
        content_ref TEXT,
        source_url TEXT NOT NULL,
        author_name TEXT NOT NULL,
        comment_text TEXT NOT NULL,
        posted_at TEXT,
        likes INTEGER NOT NULL DEFAULT 0,
        captured_at TEXT NOT NULL,
        script_version TEXT NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        grade TEXT NOT NULL DEFAULT 'irrelevant',
        hit_reasons TEXT,
        review_status TEXT NOT NULL DEFAULT 'pending'
      );
      CREATE INDEX IF NOT EXISTS idx_comment_capture_run ON comment_capture(run_id);
      CREATE INDEX IF NOT EXISTS idx_comment_capture_grade ON comment_capture(grade);
      CREATE INDEX IF NOT EXISTS idx_comment_capture_status ON comment_capture(review_status);
      CREATE INDEX IF NOT EXISTS idx_comment_capture_time ON comment_capture(captured_at);

      CREATE TABLE IF NOT EXISTS rpa_audit_log (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        at TEXT NOT NULL,
        event TEXT NOT NULL,
        platform TEXT NOT NULL,
        script_version TEXT,
        detail TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_rpa_audit_run ON rpa_audit_log(run_id);
    `);
  },
});

/* ------------------------------------------------------------------ */
/* v10 迁移：内容实体表（capture_content ——「采集了哪个视频」）           */
/* ------------------------------------------------------------------ */
registerMigration({
  version: 10,
  name: 'capture-content-table',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS capture_content (
        content_ref TEXT NOT NULL,
        platform TEXT NOT NULL,
        run_id TEXT NOT NULL,
        source_url TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        captured_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY (content_ref, platform)
      );
      CREATE INDEX IF NOT EXISTS idx_capture_content_seen ON capture_content(last_seen_at);
    `);
  },
});

/* ------------------------------------------------------------------ */
/* AuditPort 实现                                                      */
/* ------------------------------------------------------------------ */

/** 审计端口的 SQLite 实现（append-only）——collect 引擎与 MCP 溯源共用 */
export const rpaAudit = {
  append(entry: RpaAuditEntry): void {
    const d: Db = getDb();
    // 冲突目标显式化（同 A-3-4）：OR IGNORE 会连 NOT NULL 违规一起静默吞掉
    d.prepare(`
      INSERT INTO rpa_audit_log (id, run_id, at, event, platform, script_version, detail)
      VALUES (@id, @runId, @at, @event, @platform, @scriptVersion, @detail)
      ON CONFLICT(id) DO NOTHING
    `).run(entry);
  },
};

