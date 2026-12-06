/**
 * 评论采集 RPA —— 数据持久化（实现 CaptureStorePort）
 *
 * 三张表（v9 迁移，沿用 W7 ADR-0015 版本化框架 + pre-migrate 备份）：
 *   capture_run       采集作业批次
 *   comment_capture   结构化评论（主表，id 去重幂等，带分级与复核状态）
 *   rpa_audit_log     全链路审计（append-only）
 *
 * 解耦纪律：本文件是"端口实现"，只负责 SQL；业务逻辑在纯逻辑包 runner 里。
 * 上游只认 CaptureStorePort 接口，不认识本文件的存在——替换存储实现不影响 runner。
 */
import { getDb } from '../db/connection';
import { registerMigration } from '../db/migrations';
import type { CaptureStorePort } from '../../../packages/comment-rpa/src/ports';
import type {
  CapturedComment,
  CapturedContent,
  CommentQuery,
  GradedComment,
  IntentGrade,
  RpaAuditEntry,
  RpaJobInput,
  RpaRunSummary,
} from '../../../packages/comment-rpa/src/types';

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
/* CaptureStorePort 实现                                               */
/* ------------------------------------------------------------------ */

/** 把 RpaJobInput 压成一句 keywords 摘要（存库展示用） */
function keywordSummary(input: RpaJobInput): string {
  return input.targets
    .map((t) => `${t.platform}:${t.keywords.join('/')}`)
    .join(' | ')
    .slice(0, 500);
}

/** CaptureStorePort 的 SQLite 实现（单例） */
export const captureStore: CaptureStorePort = {
  createRun(runId, input, startedAt, scriptVersion) {
    // runId 由 facade 生成并贯穿（comment_capture.run_id 同值），此处只落行
    const d: Db = getDb();
    d.prepare(`
      INSERT INTO capture_run (id, platform, account_id, keyword_summary, script_version, status, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      runId,
      input.targets[0]?.platform ?? '',
      input.targets[0]?.accountId ?? null,
      keywordSummary(input),
      scriptVersion,
      'Running',
      startedAt
    );
  },

  saveComments(comments) {
    if (comments.length === 0) return;
    const d: Db = getDb();
    const insert = d.prepare(`
      INSERT INTO comment_capture
        (id, run_id, platform, account_id, content_ref, source_url, author_name, comment_text,
         posted_at, likes, captured_at, script_version)
      VALUES
        (@id, @runId, @platform, @accountId, @contentRef, @sourceUrl, @authorName, @commentText,
         @postedAt, @likes, @capturedAt, @scriptVersion)
      ON CONFLICT(id) DO NOTHING
    `);
    // A-3-4：显式字段绑定（缺键→NULL/0，多余键忽略）+ 冲突目标显式化。
    // 此前 insert.run(整对象) + INSERT OR IGNORE 两个坑叠加：
    //   ① 部分对象直接 RangeError: Missing named parameter；
    //   ② likes（NOT NULL）绑到 NULL 触发约束违规被 OR IGNORE 整行静默吞掉——数据丢失无报错。
    // 改为 ON CONFLICT(id)：主键去重语义保留，其余约束违规真报错。
    const tx = d.transaction((rows: CapturedComment[]) => {
      for (const c of rows) {
        insert.run({
          id: c.id,
          runId: c.runId,
          platform: c.platform,
          accountId: c.accountId ?? null,
          contentRef: c.contentRef ?? null,
          sourceUrl: c.sourceUrl,
          authorName: c.authorName,
          commentText: c.commentText,
          postedAt: c.postedAt ?? null,
          likes: c.likes ?? 0,
          capturedAt: c.capturedAt,
          scriptVersion: c.scriptVersion,
        });
      }
    });
    tx(comments);
  },

  saveContent(contents) {
    if (contents.length === 0) return;
    const d: Db = getDb();
    // 幂等 upsert：同内容跨批次重复采集只刷新 last_seen_at / 标题（新标题非空才覆盖）
    const upsert = d.prepare(`
      INSERT INTO capture_content
        (content_ref, platform, run_id, source_url, title, captured_at, last_seen_at)
      VALUES
        (@contentRef, @platform, @runId, @sourceUrl, @title, @capturedAt, @lastSeenAt)
      ON CONFLICT(content_ref, platform) DO UPDATE SET
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE capture_content.title END,
        source_url = excluded.source_url,
        last_seen_at = excluded.last_seen_at,
        run_id = excluded.run_id
    `);
    const tx = d.transaction((rows: CapturedContent[]) => {
      for (const c of rows) upsert.run(c);
    });
    tx(contents);
  },

  saveGrades(grades) {
    if (grades.length === 0) return;
    const d: Db = getDb();
    const update = d.prepare(`
      UPDATE comment_capture SET score = ?, grade = ?, hit_reasons = ? WHERE id = ?
    `);
    const tx = d.transaction((rows: typeof grades) => {
      for (const g of rows) {
        update.run(g.score, g.grade, JSON.stringify(g.hitReasons), g.id);
      }
    });
    tx(grades);
  },

  finishRun(summary) {
    const d: Db = getDb();
    d.prepare(`
      UPDATE capture_run SET
        status = ?, collected = ?, grade_high = ?, grade_medium = ?, grade_low = ?,
        grade_irrelevant = ?, errors = ?, finished_at = ?
      WHERE id = ?
    `).run(
      summary.status,
      summary.collected,
      summary.graded.high,
      summary.graded.medium,
      summary.graded.low,
      summary.graded.irrelevant,
      JSON.stringify(summary.errors),
      summary.finishedAt,
      summary.runId
    );
  },

  listComments(query) {
    const d: Db = getDb();
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.runId) { where.push('c.run_id = ?'); params.push(query.runId); }
    if (query.platform) { where.push('c.platform = ?'); params.push(query.platform); }
    if (query.grade) { where.push('c.grade = ?'); params.push(query.grade); }
    if (query.reviewStatus) { where.push('c.review_status = ?'); params.push(query.reviewStatus); }
    if (query.keyword) { where.push('(c.author_name LIKE ? OR c.comment_text LIKE ?)'); params.push(`%${query.keyword}%`, `%${query.keyword}%`); }
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 2000);
    // LEFT JOIN 内容实体：每条评论带回所属内容标题（「采集了哪个视频」）
    const sql = `
      SELECT c.*, cc.title AS content_title
      FROM comment_capture c
      LEFT JOIN capture_content cc
        ON cc.content_ref = c.content_ref AND cc.platform = c.platform
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.captured_at DESC LIMIT ?`;
    const rows = d.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(rowToGraded);
  },

  setReviewStatusBatch(ids, status) {
    if (ids.length === 0) return [];
    const d: Db = getDb();
    const update = d.prepare('UPDATE comment_capture SET review_status = ? WHERE id = ? AND review_status = ?');
    const ok: string[] = [];
    const tx = d.transaction((items: string[]) => {
      for (const id of items) {
        const r = update.run(status, id, 'pending');
        if (r.changes > 0) ok.push(id);
      }
    });
    tx(ids);
    return ok;
  },

  purgeOlderThan(cutoffIso) {
    const d: Db = getDb();
    const r = d.prepare('DELETE FROM comment_capture WHERE captured_at < ?').run(cutoffIso);
    // 内容实体跟随清理：最近未见且已无评论引用的行一并删除（留存口径一致）
    d.prepare(`
      DELETE FROM capture_content
      WHERE last_seen_at < ?
        AND content_ref NOT IN (
          SELECT DISTINCT content_ref FROM comment_capture WHERE content_ref IS NOT NULL
        )
    `).run(cutoffIso);
    return r.changes;
  },
};

/** DB 行 → GradedComment（解析 hit_reasons JSON） */
function rowToGraded(r: Record<string, unknown>): GradedComment {
  let hitReasons: string[] = [];
  try {
    const raw = r.hit_reasons;
    if (typeof raw === 'string' && raw) hitReasons = JSON.parse(raw) as string[];
  } catch {
    hitReasons = [];
  }
  return {
    id: String(r.id),
    runId: String(r.run_id),
    platform: String(r.platform),
    accountId: r.account_id ? String(r.account_id) : undefined,
    contentRef: r.content_ref ? String(r.content_ref) : undefined,
    sourceUrl: String(r.source_url),
    authorName: String(r.author_name),
    commentText: String(r.comment_text),
    postedAt: r.posted_at ? String(r.posted_at) : undefined,
    likes: Number(r.likes) || 0,
    capturedAt: String(r.captured_at),
    scriptVersion: String(r.script_version),
    contentTitle: r.content_title ? String(r.content_title) : undefined,
    score: Number(r.score) || 0,
    grade: (r.grade as IntentGrade) ?? 'irrelevant',
    hitReasons,
    reviewStatus: (r.review_status as GradedComment['reviewStatus']) ?? 'pending',
  };
}

/** 审计端口的 SQLite 实现 */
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
  query(runId?: string): RpaAuditEntry[] {
    const d: Db = getDb();
    const rows = (runId
      ? d.prepare('SELECT * FROM rpa_audit_log WHERE run_id = ? ORDER BY at ASC').all(runId)
      : d.prepare('SELECT * FROM rpa_audit_log ORDER BY at DESC LIMIT 500').all()) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      at: String(r.at),
      event: String(r.event) as RpaAuditEntry['event'],
      platform: String(r.platform),
      scriptVersion: String(r.script_version ?? ''),
      detail: String(r.detail ?? ''),
    }));
  },
};

/** 作业汇总查询（UI 用） */
export function listRuns(limit = 50): RpaRunSummary[] {
  const d: Db = getDb();
  const rows = d.prepare('SELECT * FROM capture_run ORDER BY started_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    runId: String(r.id),
    status: String(r.status) as RpaRunSummary['status'],
    platform: String(r.platform),
    accountId: r.account_id ? String(r.account_id) : undefined,
    keywordSummary: r.keyword_summary ? String(r.keyword_summary) : undefined,
    collected: Number(r.collected) || 0,
    graded: {
      high: Number(r.grade_high) || 0,
      medium: Number(r.grade_medium) || 0,
      low: Number(r.grade_low) || 0,
      irrelevant: Number(r.grade_irrelevant) || 0,
    },
    errors: (() => { try { return JSON.parse(String(r.errors || '[]')) as string[]; } catch { return []; } })(),
    startedAt: String(r.started_at),
    finishedAt: String(r.finished_at ?? ''),
  }));
}
