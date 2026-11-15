/**
 * T-07-004（ADR-0015）：版本化迁移框架单测。
 * 覆盖：新库 v1 基线应用并写回 user_version、存量库（v0+有数据）迁移前备份、
 *       迁移失败回滚且 user_version 不推进、备份失败 fail-closed、
 *       v4 运营域表 drop（T-DL-004）与备份留存。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import './helpers/mock-electron';
import { getDb } from '../../client/services/sqlite';
import {
  runMigrations,
  MigrationError,
  MIGRATIONS,
  latestVersion,
} from '../../client/services/db/migrations';
import { backupDir } from '../../client/services/db/backup';

beforeEach(() => {
  fs.mkdirSync(backupDir(), { recursive: true });
  for (const f of fs.readdirSync(backupDir())) fs.unlinkSync(path.join(backupDir(), f));
});

/** 独立临时库（不经 getDb 单例，模拟任意状态） */
function openRaw(name: string): Database.Database {
  const p = path.join(backupDir(), '..', `${name}.db`);
  return new Database(p) as unknown as Database.Database;
}

describe('迁移框架（ADR-0015）', () => {
  it('新库：getDb 首次调用即完成 v1 基线并写回 user_version；再次 runMigrations no-op', () => {
    // getDb() 内部已执行 runMigrations（启动链路唯一入口）
    expect((getDb() as any).pragma('user_version', { simple: true })).toBe(latestVersion());
    // 业务表存在
    const tables = (
      (getDb() as any)
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('leads','b2b_meta','b2b_browse_sessions')")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(tables.length).toBe(3);
    // T-DL-004：运营发布域表不再出现在新库（v1 基线不建，v4 drop 为 no-op）
    const dropped = (getDb() as any)
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('schedule_items','publish_records','content_plans','ops_plans','ticket_logs')")
      .all() as Array<{ name: string }>;
    expect(dropped).toHaveLength(0);

    const r2 = runMigrations(getDb() as never);
    expect(r2.applied).toEqual([]);
    expect(r2.preMigrateBackup).toBeUndefined();
  });

  it('存量库（v0 有数据）：迁移前自动生成 pre-migrate 加密快照，数据不丢', () => {
    const raw = openRaw('legacy');
    // 旧 schema 的真实形态：列比当前基线少（历史版本遗留），迁移把它升到当前结构。
    // 注：载体选 b2b_meta（存活表）——content_plans 已随 v4 drop，不再作存量样本。
    raw.exec('CREATE TABLE b2b_meta (key TEXT PRIMARY KEY, value TEXT)');
    raw.prepare("INSERT INTO b2b_meta VALUES ('legacy-config', '旧配置')")
      .run();
    raw.pragma('user_version = 0');
    raw.close();

    // 用 getDb 单例之外的库跑迁移：直接对新连接执行
    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', 'legacy.db')
    ) as unknown as Database.Database;
    const r = runMigrations(conn);
    expect(r.preMigrateBackup).toBeTruthy();
    expect(fs.existsSync(r.preMigrateBackup!)).toBe(true);
    // 快照是加密档（非明文 SQLite）
    const head = fs.readFileSync(r.preMigrateBackup!).subarray(0, 6).toString('utf8');
    expect(head).toBe('ZKBAK1');
    // 数据完好 + 版本推进
    const row = conn.prepare("SELECT value FROM b2b_meta WHERE key='legacy-config'").get() as { value: string };
    expect(row.value).toBe('旧配置');
    expect(conn.pragma('user_version', { simple: true })).toBe(latestVersion());
    conn.close();
  });

  it('T-DL-004 存量库升级：运营域表（schedule_items/publish_records/content_plans/ops_plans/ticket_logs）drop 且 pre-migrate 备份留存', () => {
    const raw = openRaw('ops-legacy');
    // v3 时点的运营域真实形态：五张表齐备且有数据
    raw.exec(`
      CREATE TABLE schedule_items (id TEXT PRIMARY KEY, date TEXT, title TEXT);
      CREATE TABLE publish_records (id TEXT PRIMARY KEY, schedule_item_id TEXT, status TEXT);
      CREATE TABLE content_plans (platform TEXT PRIMARY KEY, directions TEXT);
      CREATE TABLE ops_plans (week_start TEXT PRIMARY KEY, theme TEXT);
      CREATE TABLE ticket_logs (id TEXT PRIMARY KEY, title TEXT);
      CREATE TABLE channel_accounts (id TEXT PRIMARY KEY, platform TEXT, name TEXT);
    `);
    raw.prepare("INSERT INTO schedule_items VALUES ('s1', '2026-02-01', '旧排期')").run();
    raw.prepare("INSERT INTO publish_records VALUES ('p1', 's1', 'Published')").run();
    raw.pragma('user_version = 3');
    raw.close();

    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', 'ops-legacy.db')
    ) as unknown as Database.Database;
    const r = runMigrations(conn);
    // v4 迁移被应用
    expect(r.applied.some((m) => m.version === 4)).toBe(true);
    // 迁移前备份已生成（旧运营数据可回溯）
    expect(r.preMigrateBackup).toBeTruthy();
    expect(fs.existsSync(r.preMigrateBackup!)).toBe(true);
    // 五张表已不存在
    const left = conn
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('schedule_items','publish_records','content_plans','ops_plans','ticket_logs')")
      .all() as Array<{ name: string }>;
    expect(left).toHaveLength(0);
    // 采集账号域落位（T-AC-001 v5：channel_accounts 退场、collector_accounts 承接）+ 版本推进
    expect(
      (conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='collector_accounts'").all() as unknown[]).length
    ).toBe(1);
    expect(conn.pragma('user_version', { simple: true })).toBe(latestVersion());
    conn.close();
  });

  it('迁移失败：事务回滚、user_version 不推进、抛 MigrationError 带恢复指引', () => {
    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', 'failcase.db')
    ) as unknown as Database.Database;
    conn.exec('CREATE TABLE marks (id TEXT PRIMARY KEY, v TEXT)');
    conn.prepare("INSERT INTO marks VALUES ('a', '1')").run();

    const failingVersion = latestVersion() + 1;
    const lastGoodVersion = latestVersion(); // v1..vN（含 v2 digest 补列）全部成功后停在这里
    const failing: (typeof MIGRATIONS)[number] = {
      version: failingVersion,
      name: 'boom-migration',
      up: (d) => {
        d.exec("INSERT INTO marks VALUES ('b', '2')"); // 成功
        d.exec('CREATE TABLE marks_definitely_broken (no_suchSyntax'); // 抛错 → 整体回滚
      },
    };
    const saved = MIGRATIONS.length;
    MIGRATIONS.push(failing);
    try {
      expect(() => runMigrations(conn)).toThrow(MigrationError);
      const err = (() => {
        try {
          runMigrations(conn);
        } catch (e) {
          return e as MigrationError;
        }
        return undefined;
      })();
      expect(err?.version).toBe(failingVersion);
      expect(err?.name).toBe('boom-migration');
      expect(err?.backupFile).toBeTruthy(); // 有退路
      // 回滚：半途插入的行不存在；user_version 停在迁移前
      const rows = (conn.prepare('SELECT COUNT(*) AS c FROM marks').get() as { c: number }).c;
      expect(rows).toBe(1);
      expect(conn.pragma('user_version', { simple: true })).toBe(lastGoodVersion); // 停在最后成功的版本
    } finally {
      MIGRATIONS.splice(saved);
      conn.close();
    }
  });

  it('迁移前备份生成失败：fail-closed，拒绝执行迁移', () => {
    const conn = new (require('better-sqlite3'))(
      path.join(backupDir(), '..', 'nobak.db')
    ) as unknown as Database.Database;
    conn.exec('CREATE TABLE t1 (id TEXT PRIMARY KEY)');

    // 令 backups 目录不可写 → createBackupSync 抛错
    const dir = backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const mode = fs.statSync(dir).mode;
    fs.chmodSync(dir, 0o500); // r-x：禁止写入

    try {
      expect(() => runMigrations(conn)).toThrow(MigrationError);
      try {
        runMigrations(conn);
      } catch (e) {
        expect((e as MigrationError).name).toBe('pre-migrate-backup');
      }
      expect(conn.pragma('user_version', { simple: true })).toBe(0);
    } finally {
      fs.chmodSync(dir, mode);
      conn.close();
    }
  });
});
