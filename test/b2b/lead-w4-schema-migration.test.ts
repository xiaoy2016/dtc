/**
 * BUG-002 迁移 v7「legacy-w4-lead-schema」单测（真机缺陷回归固化）。
 * 真机形态：userData 库 user_version=6，leads 缺 W4/FR-E8/E9 列（quality/merged_into/identity）、
 * 缺 lead_dupes/merge_log 表——这些对象只存在于 v1 基线建表 SQL，v1 仅对 user_version<1 的库执行，
 * 存量老库（user_version 已推进）永远不会重跑基线，v2~v6 均未覆盖，启动即
 * lead:list 报 no such column: quality、lead:dupeList 报 no such table: lead_dupes。
 * 覆盖：① 真机形态存量库经 getDb() 启动链自动升 v7 后 leadList/leadDupeList 恢复可用 +
 *        pre-migrate 备份留存；② 真机链式升级（v5 完成态 → v6 → v7，v6/v7 效果同时落位）；
 *        ③ v1 新库升 v7 幂等（列/表不重复加建、CHECK 语义与基线同构、重复迁移 no-op）。
 * 既有迁移用例（test/b2b/migrations.test.ts、test/mining/lead-quality-migration.test.ts）不受影响。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import './helpers/mock-electron'; // 必须第一行：electron mock（userData 指向临时目录）
import { backupDir, closeDb, getDb } from '../../client/services/sqlite';
import { latestVersion, runMigrations } from '../../client/services/db/migrations';
import { leadGet, leadList } from '../../client/services/db/leads';
import { leadDupeInsert, leadDupeList } from '../../client/services/db/lead-dupes';
import type { LeadCandidate, LeadDuplicateMatch } from '../../client/shared/contract';

const OPS_DB = () => path.join(backupDir(), '..', 'ops.db');

beforeEach(() => {
  closeDb();
  // 同文件用例共享 mock userData：每个用例前清掉库文件（含 WAL 残留）与迁移备份，保证场景独立
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(OPS_DB() + suffix)) fs.unlinkSync(OPS_DB() + suffix);
  }
  fs.mkdirSync(backupDir(), { recursive: true });
  for (const f of fs.readdirSync(backupDir())) fs.unlinkSync(path.join(backupDir(), f));
});

/** 真机缺陷形态：leads 为 FR-E8/E9 之前的旧 initSchema 产物（缺 quality/merged_into/identity），且缺 lead_dupes/merge_log */
const LEGACY_LEADS_SQL = `
  CREATE TABLE leads (
    id                    TEXT PRIMARY KEY,
    name                  TEXT NOT NULL,
    phone                 TEXT NOT NULL DEFAULT '',
    source                TEXT NOT NULL,
    grade                 TEXT NOT NULL CHECK (grade IN ('A','B','C')) DEFAULT 'B',
    demand                TEXT NOT NULL DEFAULT '',
    budget                REAL NOT NULL DEFAULT 0,
    status                TEXT NOT NULL CHECK (status IN ('Following','Valid','Invalid','Appointed','Converted')) DEFAULT 'Valid',
    next_follow_up        TEXT NOT NULL DEFAULT '',
    follow_up_count       INTEGER NOT NULL DEFAULT 0,
    follow_up_history     TEXT NOT NULL DEFAULT '[]',
    is_customer_created   INTEGER NOT NULL DEFAULT 0,
    from_capture_id       TEXT,
    initial_score         INTEGER NOT NULL DEFAULT 0,
    suggested_reply       TEXT NOT NULL DEFAULT '',
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
  );
`;

function insertLegacyLead(raw: Database.Database): void {
  raw.prepare(`
    INSERT INTO leads (id, name, phone, source, grade, demand, budget, status, next_follow_up, created_at, updated_at)
    VALUES ('lead_legacy1', '存量王先生', '13800138000', '抖音评论', 'B', '全屋定制', 120000,
            'Valid', '', '2026-11-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z')
  `).run();
}

const candidate: LeadCandidate = {
  company: '重复陶瓷有限公司',
  contacts: ['13900139000'],
  region: '佛山',
  signals: ['采购'],
  evidence: '证据原文',
  url: 'https://example.com/p1',
  hits: 1,
};
const match: LeadDuplicateMatch = {
  ruleLevel: 'L3',
  matchedLeadId: 'lead_legacy1',
  confidence: 'medium',
  basis: '同名同区域',
};

describe('迁移 v7 legacy-w4-lead-schema（BUG-002 存量老库补齐 W4/FR-E9 schema）', () => {
  it('真机形态存量库（v6、缺 quality 列与 lead_dupes 表）：getDb 启动链自动修复，leadList/leadDupeList 恢复可用', () => {
    // 直接在 mocked userData 下落一个 ops.db（user_version=6、旧形态）——getDb() 打开它即复刻真机启动链
    const raw = new Database(OPS_DB()) as unknown as Database.Database;
    raw.exec(LEGACY_LEADS_SQL);
    insertLegacyLead(raw);
    raw.pragma('user_version = 6');
    raw.close();

    // 服务函数内部 getDb() → runMigrations 自动升 v7，不再抛 SqliteError
    const rows = leadList();
    expect((getDb() as any).pragma('user_version', { simple: true })).toBe(latestVersion());

    // leads 三列补齐且恰各一列（幂等加列），存量行可读（quality 由读取层兜底为 pending）
    const cols = ((getDb() as any).prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    for (const c of ['quality', 'merged_into', 'identity']) {
      expect(cols.filter((x) => x === c)).toHaveLength(1);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('lead_legacy1');
    expect(rows[0].quality.label).toBe('pending');
    expect(rows[0].mergedInto).toBeNull();
    expect(leadGet('lead_legacy1')?.name).toBe('存量王先生');

    // lead_dupes/merge_log 落位，队列读写闭环（lead:dupeList 语义恢复）
    const dupe = leadDupeInsert({
      id: 'dupe_v7_1',
      candidate,
      matchedLeadId: 'lead_legacy1',
      match,
      status: 'pending',
    });
    expect(leadDupeList({ status: 'pending' }).map((x) => x.id)).toContain(dupe.id);
    const tables = (
      (getDb() as any)
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lead_dupes','merge_log')")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(tables.sort()).toEqual(['lead_dupes', 'merge_log']);

    // 存量库有数据即 pre-migrate 快照先行（旧数据可回溯，ADR-0019）
    expect(fs.readdirSync(backupDir()).length).toBeGreaterThan(0);
  });

  it('真机链式升级（v5 完成态 → v6 → v7）：闸门四列与线索域 schema 一并落位', () => {
    const raw = new Database(OPS_DB()) as unknown as Database.Database;
    // v5 完成态三张关键表的真实形态：comment_leads/comment_evidence 无闸门列（v6 补）、leads 无 W4 列（v7 补）
    raw.exec(`
      ${LEGACY_LEADS_SQL}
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
      CREATE TABLE comment_evidence (
        id         TEXT PRIMARY KEY,
        lead_id    TEXT NOT NULL,
        image_path TEXT NOT NULL,
        ocr_text   TEXT NOT NULL DEFAULT '',
        source     TEXT NOT NULL CHECK (source IN ('cruise','manual')) DEFAULT 'manual',
        platform   TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `);
    insertLegacyLead(raw);
    raw.prepare(`
      INSERT INTO comment_leads (id, platform, content_ref, source_type, author_name, author_key, comment_text,
        first_seen_at, last_seen_at, created_at, updated_at)
      VALUES ('cl_chain1', 'douyin', 'https://www.douyin.com/video/9', 'owned', 'Alice', 'douyin::alice',
        '多少钱', '2026-11-10T09:00:00.000Z', '2026-11-10T09:00:00.000Z',
        '2026-11-10T09:00:00.000Z', '2026-11-10T09:00:00.000Z')
    `).run();
    raw.pragma('user_version = 5');
    raw.close();

    // 启动链一次跑完 v6+v7：两个迁移的效果必须同时在场
    const rows = leadList();
    expect((getDb() as any).pragma('user_version', { simple: true })).toBe(latestVersion());

    // v6 效果：comment_leads 闸门四列 + 默认标签
    const clRow = (getDb() as any)
      .prepare('SELECT author_name_raw, quality, dedup_key FROM comment_leads WHERE id = ?')
      .get('cl_chain1') as Record<string, string>;
    expect(clRow.author_name_raw).toBe('Alice');
    expect(clRow.quality).toBe('pending_review');
    expect(clRow.dedup_key).toBe('douyin::alice');

    // v7 效果：leads 三列 + lead_dupes/merge_log
    const cols = ((getDb() as any).prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    for (const c of ['quality', 'merged_into', 'identity']) {
      expect(cols.filter((x) => x === c)).toHaveLength(1);
    }
    expect(rows.map((r) => r.id)).toContain('lead_legacy1');
    expect(
      (
        (getDb() as any)
          .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name IN ('lead_dupes','merge_log')")
          .get() as { c: number }
      ).c
    ).toBe(2);
  });

  it('v1 新库升 v7 幂等：列/表不重复加建、CHECK 语义与基线同构、重复迁移 no-op', () => {
    // 空库直跑迁移注册表：v1 基线已直建全部对象，v7 必须为纯 no-op 不漂移
    const conn = new Database(path.join(backupDir(), '..', 'v1-fresh.db')) as unknown as Database.Database;
    const r = runMigrations(conn);
    expect(r.applied.some((m) => m.version === 7)).toBe(true);
    expect(conn.pragma('user_version', { simple: true })).toBe(latestVersion());

    // 幂等加列：三列恰好各一列（不重复 ALTER）
    const cols = (conn.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>).map((c) => c.name);
    for (const c of ['quality', 'merged_into', 'identity']) {
      expect(cols.filter((x) => x === c)).toHaveLength(1);
    }
    // 幂等建表：两表恰一表，且状态 CHECK 与基线同构（非法 status 拒绝）
    expect(
      (conn.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='lead_dupes'").get() as { c: number }).c
    ).toBe(1);
    expect(
      (conn.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='merge_log'").get() as { c: number }).c
    ).toBe(1);
    expect(() =>
      conn
        .prepare(
          "INSERT INTO lead_dupes (id, candidate, matched_lead_id, match, status, created_at) VALUES ('d1','{}','l1','{}','bogus','t')"
        )
        .run()
    ).toThrow();

    // 已是最新版本：再次 runMigrations no-op（每次启动都走这里，开销一次 pragma 读取）
    const r2 = runMigrations(conn);
    expect(r2.applied).toEqual([]);
    conn.close();
  });
});
