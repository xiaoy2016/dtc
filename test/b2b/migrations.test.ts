/**
 * T-07-004（ADR-0015）：版本化迁移框架单测。
 * 覆盖：新库 v1 基线应用并写回 user_version、存量库（v0+有数据）迁移前备份、
 *       迁移失败回滚且 user_version 不推进、备份失败 fail-closed。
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

    const r2 = runMigrations(getDb() as never);
    expect(r2.applied).toEqual([]);
    expect(r2.preMigrateBackup).toBeUndefined();
  });

  it('存量库（v0 有数据）：迁移前自动生成 pre-migrate 加密快照，数据不丢', () => {
    const raw = openRaw('legacy');
    // 旧 schema 的真实形态：列比当前基线少（历史版本遗留），迁移把它升到当前结构
    raw.exec('CREATE TABLE content_plans (platform TEXT PRIMARY KEY, directions TEXT)');
    raw.prepare("INSERT INTO content_plans VALUES ('TikTok', '旧配置')")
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
    const row = conn.prepare("SELECT directions FROM content_plans WHERE platform='TikTok'").get() as { directions: string };
    expect(row.directions).toBe('旧配置');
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
