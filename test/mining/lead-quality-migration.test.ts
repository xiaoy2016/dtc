/**
 * T-AC-006 迁移 v6 单测（设计：docs/需求/11-获客采集重设计.html §11.4）。
 * 覆盖：v5 态存量库升级——comment_leads 补 quality/author_name_raw/author_user_id/dedup_key
 * （name_raw 回填=原值、quality 默认 pending_review、dedup_key 回填=author_key、author_name 原位
 * 标准化重写）、唯一索引重建（dedup_key 语义）、comment_evidence.dedupe_key 幂等键列；
 * pre-migrate 备份留存。既有迁移框架用例（test/b2b/migrations.test.ts）不受影响。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import '../b2b/helpers/mock-electron'; // 必须第一行：electron mock（userData 指向临时目录）
// 经 barrel 先完成 connection→migrations 初始化链（避免 migrations 直连导入的循环加载 TDZ）
import { backupDir } from '../../client/services/sqlite';
import {
  runMigrations,
  latestVersion,
} from '../../client/services/db/migrations';

beforeEach(() => {
  fs.mkdirSync(backupDir(), { recursive: true });
  for (const f of fs.readdirSync(backupDir())) fs.unlinkSync(path.join(backupDir(), f));
});

/** 独立临时库（不经 getDb 单例，模拟任意状态） */
function openRaw(name: string): Database.Database {
  const p = path.join(backupDir(), '..', `${name}.db`);
  return new Database(p) as unknown as Database.Database;
}

/** v5 时点的真实形态：comment_leads / comment_evidence 为 v6 之前的结构（无闸门列） */
function buildLegacyDb(name: string): Database.Database {
  const raw = openRaw(name);
  raw.exec(`
    CREATE TABLE comment_leads (
      id                 TEXT PRIMARY KEY,
      platform           TEXT NOT NULL,
      channel_account_id TEXT,
      content_ref        TEXT NOT NULL DEFAULT '',
      source_type        TEXT NOT NULL CHECK (source_type IN ('owned','public')),
      author_name        TEXT NOT NULL,
      author_key         TEXT NOT NULL,
      comment_text       TEXT NOT NULL,
      comment_count      INTEGER NOT NULL DEFAULT 1,
      intent_score       INTEGER NOT NULL DEFAULT 0,
      intent_signals     TEXT NOT NULL DEFAULT '[]',
      summary            TEXT NOT NULL DEFAULT '',
      suggested_reply    TEXT NOT NULL DEFAULT '',
      suggested_dm       TEXT NOT NULL DEFAULT '',
      hook               TEXT NOT NULL DEFAULT '',
      stage              TEXT NOT NULL CHECK (stage IN ('New','Replied','Messaged','Contacted','Imported','Discarded')) DEFAULT 'New',
      imported_lead_id   TEXT,
      execution_log      TEXT NOT NULL DEFAULT '[]',
      first_seen_at      TEXT NOT NULL,
      last_seen_at       TEXT NOT NULL,
      created_at         TEXT NOT NULL,
      updated_at         TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_comment_leads_author ON comment_leads(author_key);
    CREATE INDEX idx_comment_leads_stage ON comment_leads(stage);
    CREATE INDEX idx_comment_leads_platform ON comment_leads(platform);
    CREATE TABLE comment_evidence (
      id         TEXT PRIMARY KEY,
      lead_id    TEXT NOT NULL,
      image_path TEXT NOT NULL,
      ocr_text   TEXT NOT NULL DEFAULT '',
      source     TEXT NOT NULL CHECK (source IN ('cruise','manual')) DEFAULT 'manual',
      platform   TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_comment_evidence_lead ON comment_evidence(lead_id);
  `);
  // 存量样本：raw 昵称带零宽字符与全角空格（T-AC-006 标准化回填的对象）
  raw.prepare(`
    INSERT INTO comment_leads
      (id, platform, content_ref, source_type, author_name, author_key, comment_text,
       intent_score, first_seen_at, last_seen_at, created_at, updated_at)
    VALUES
      ('cl_legacy1', 'douyin', 'https://www.douyin.com/video/9', 'owned',
       '  Ａｌｉｃｅ\u200B ', 'douyin::alice', '多少钱',
       80, '2026-11-10T09:00:00.000Z', '2026-11-10T09:00:00.000Z',
       '2026-11-10T09:00:00.000Z', '2026-11-10T09:00:00.000Z')
  `).run();
  raw.prepare(`
    INSERT INTO comment_evidence (id, lead_id, image_path, ocr_text, source, platform, created_at)
    VALUES ('ev_legacy1', 'cl_legacy1', '/tmp/old.jpg', '多少钱', 'cruise', 'douyin', '2026-11-10T09:00:00.000Z')
  `).run();
  raw.pragma('user_version = 5');
  return raw;
}

describe('迁移 v6（T-AC-006 线索质检闸门列）', () => {
  it('v5 存量库升级：闸门四列回填正确 + 幂等键列可用 + pre-migrate 备份留存', () => {
    const name = 'v6-legacy';
    buildLegacyDb(name);
    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', `${name}.db`)
    ) as unknown as Database.Database;

    const r = runMigrations(conn);
    expect(r.applied.some((m) => m.version === 6)).toBe(true);
    expect(r.preMigrateBackup).toBeTruthy();
    expect(fs.existsSync(r.preMigrateBackup!)).toBe(true);
    expect(conn.pragma('user_version', { simple: true })).toBe(latestVersion());

    // 质量标签默认 pending_review；author_name_raw 回填=原 raw；author_name 原位标准化重写；
    // dedup_key 回填=author_key（无 uid 存量行语义无缝）
    const row = conn
      .prepare(
        'SELECT author_name, author_name_raw, author_user_id, quality, dedup_key, author_key FROM comment_leads WHERE id = ?'
      )
      .get('cl_legacy1') as Record<string, string | null>;
    expect(row.author_name_raw).toBe('  Ａｌｉｃｅ\u200B ');
    expect(row.author_name).toBe('Alice');
    expect(row.author_user_id).toBeNull();
    expect(row.quality).toBe('pending_review');
    expect(row.dedup_key).toBe('douyin::alice');
    expect(row.author_key).toBe('douyin::alice');

    // 幂等键列：dedupe_key 可写可查（存量 NULL 不参与幂等判定）
    const ev = conn
      .prepare('SELECT dedupe_key FROM comment_evidence WHERE id = ?')
      .get('ev_legacy1') as { dedupe_key: string | null };
    expect(ev.dedupe_key).toBeNull();
    conn
      .prepare('UPDATE comment_evidence SET dedupe_key = ? WHERE id = ?')
      .run('douyin.com/video/9::多少钱', 'ev_legacy1');
    expect(
      (conn.prepare('SELECT id FROM comment_evidence WHERE dedupe_key = ?').get('douyin.com/video/9::多少钱') as { id: string }).id
    ).toBe('ev_legacy1');
    conn.close();
  });

  it('唯一索引重建为 dedup_key：同 dedup_key 插入冲突，同昵称不同 uid 可共存', () => {
    const name = 'v6-index';
    buildLegacyDb(name);
    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', `${name}.db`)
    ) as unknown as Database.Database;
    runMigrations(conn);

    // 旧 author_key 唯一索引已让位：同昵称不同 uid 可共存（duplicate 标记场景的前提）
    const base = conn.prepare('SELECT * FROM comment_leads WHERE id = ?').get('cl_legacy1') as Record<string, unknown>;
    const insert = conn.prepare(`
      INSERT INTO comment_leads
        (id, platform, content_ref, source_type, author_name, author_name_raw, author_user_id,
         author_key, dedup_key, quality, comment_text, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES (@id, @platform, @content_ref, @source_type, @author_name, @author_name_raw, @author_user_id,
              @author_key, @dedup_key, @quality, @comment_text, @first_seen_at, @last_seen_at, @created_at, @updated_at)
    `);
    expect(() =>
      insert.run({
        ...base,
        id: 'cl_uid2',
        author_user_id: 'u-002',
        dedup_key: 'douyin::uid:u-002',
        quality: 'duplicate',
      })
    ).not.toThrow();
    // 同 dedup_key 仍唯一
    expect(() =>
      insert.run({ ...base, id: 'cl_dup', author_user_id: 'u-003', dedup_key: 'douyin::uid:u-002', quality: 'pending_review' })
    ).toThrow();
    conn.close();
  });
});
