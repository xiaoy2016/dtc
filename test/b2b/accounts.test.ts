/**
 * T-AC-001（ADR-0021）：采集账号域单测。
 * 覆盖：collector_accounts CRUD（默认态/更新/健康度推进/删除）、
 *       新库基线（v1 直建 collector_accounts，channel_accounts 不再出现）、
 *       迁移 v5 存量库升级（账号搬迁/status 归 unverified/旧表 drop/备份留存）。
 */
import './helpers/mock-electron';
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  accountList,
  accountGet,
  accountSave,
  accountRemove,
  accountUpdateStatus,
} from '../../client/services/accounts/account-store';
import { getDb } from '../../client/services/sqlite';
import { runMigrations, latestVersion } from '../../client/services/db/migrations';
import { backupDir } from '../../client/services/db/backup';

beforeEachTest();

function beforeEachTest() {
  fs.mkdirSync(backupDir(), { recursive: true });
  for (const f of fs.readdirSync(backupDir())) fs.unlinkSync(path.join(backupDir(), f));
}

/** 独立临时库（不经 getDb 单例，模拟任意版本状态） */
function openRaw(name: string): Database.Database {
  const p = path.join(backupDir(), '..', `${name}.db`);
  return new Database(p) as unknown as Database.Database;
}

describe('采集账号 CRUD（ADR-0021 account-store）', () => {
  it('save 新建：默认 unverified、last_checked 空、名称 trim、id acc_ 前缀', () => {
    const { id } = accountSave({ platform: 'RedNote', name: '  小红书主号  ' });
    expect(id).toMatch(/^acc_/);
    const rec = accountGet(id)!;
    expect(rec).toBeTruthy();
    expect(rec.name).toBe('小红书主号');
    expect(rec.platform).toBe('RedNote');
    expect(rec.status).toBe('unverified');
    expect(rec.lastChecked).toBeNull();
    // 列表出口（API 视角）不携带凭证类字段
    const listed = accountList();
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('credentialPreview');
    expect(listed[0]).not.toHaveProperty('credentials');
  });

  it('save 更新：改名保留健康度（status/last_checked/created_at 不动）', () => {
    const { id } = accountSave({ platform: 'TikTok', name: '抖音号' });
    accountUpdateStatus(id, 'connected');
    const before = accountGet(id)!;
    const { id: id2 } = accountSave({ id, platform: 'TikTok', name: '抖音-主号' });
    expect(id2).toBe(id);
    const after = accountGet(id)!;
    expect(after.name).toBe('抖音-主号');
    expect(after.status).toBe('connected');
    expect(after.lastChecked).toBe(before.lastChecked);
    expect(after.createdAt).toBe(before.createdAt);
  });

  it('updateStatus 推进健康度：connected/expired 写入 last_checked；remove 删除', () => {
    const { id } = accountSave({ platform: 'Kuaishou', name: '快手号' });
    accountUpdateStatus(id, 'connected');
    expect(accountGet(id)!.status).toBe('connected');
    expect(accountGet(id)!.lastChecked).toBeTruthy();
    accountUpdateStatus(id, 'expired');
    expect(accountGet(id)!.status).toBe('expired');
    accountRemove(id);
    expect(accountGet(id)).toBeNull();
    // 单例库跨用例共享：断言被删 id 不再出现在列表（而非全表清空）
    expect(accountList().some((a) => a.id === id)).toBe(false);
  });
});

describe('迁移 v5 collector-accounts-domain（T-AC-001 / ADR-0021）', () => {
  it('新库：v1 基线直建 collector_accounts，channel_accounts 不再出现', () => {
    const d = getDb();
    const tables = (
      d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('collector_accounts','channel_accounts')")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(tables).toEqual(['collector_accounts']);
    expect(d.pragma('user_version', { simple: true })).toBe(latestVersion());
  });

  it('存量库（v4 有账号数据）：账号搬迁 status 归 unverified、id 引用不断链、旧表 drop、备份留存', () => {
    const raw = openRaw('acct-legacy');
    // v4 时点 channel_accounts 真实形态（发布语义：mode/credentials/token_cache/disabled）
    raw.exec(`
      CREATE TABLE channel_accounts (
        id             TEXT PRIMARY KEY,
        platform       TEXT NOT NULL,
        name           TEXT NOT NULL,
        mode           TEXT NOT NULL DEFAULT 'semi-auto',
        credentials    TEXT NOT NULL,
        token_cache    TEXT,
        status         TEXT NOT NULL DEFAULT 'unverified',
        last_checked   TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      );
    `);
    raw.prepare(
      "INSERT INTO channel_accounts VALUES ('cha_a1', 'RedNote', '旧小红书', 'semi-auto', 'enc:xxx', NULL, 'connected', '2026-01-01T00:00:00Z', '2025-12-01T00:00:00Z', '2026-01-02T00:00:00Z')"
    ).run();
    raw.prepare(
      "INSERT INTO channel_accounts VALUES ('cha_a2', 'TikTok', '旧抖音', 'api', 'plain:yyy', NULL, 'disabled', NULL, '2025-11-01T00:00:00Z', '2025-11-01T00:00:00Z')"
    ).run();
    // 采集语义引用方（comment_leads.channel_account_id）挂在旧 id 上
    raw.pragma('user_version = 4');
    raw.close();

    const conn = new Database(
      path.join(backupDir(), '..', 'acct-legacy.db')
    ) as unknown as Database.Database;
    const r = runMigrations(conn);
    expect(r.applied.some((m) => m.version === 5)).toBe(true);
    // pre-migrate 备份留存（旧账号数据可回溯）
    expect(r.preMigrateBackup).toBeTruthy();
    expect(fs.existsSync(r.preMigrateBackup!)).toBe(true);

    // 搬迁：id 原样保留（引用不断链）、name/created_at 保留；status 全置 unverified、last_checked 清空
    const rows = conn
      .prepare('SELECT id, platform, name, status, last_checked, created_at FROM collector_accounts ORDER BY id')
      .all() as Array<{ id: string; platform: string; name: string; status: string; last_checked: string | null; created_at: string }>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      id: 'cha_a1', platform: 'RedNote', name: '旧小红书',
      status: 'unverified', last_checked: null, created_at: '2025-12-01T00:00:00Z',
    });
    expect(rows[1].id).toBe('cha_a2');
    expect(rows[1].status).toBe('unverified');
    // 发布语义表彻底退场 + 版本推进
    expect(
      (conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='channel_accounts'").all() as unknown[]).length
    ).toBe(0);
    expect(conn.pragma('user_version', { simple: true })).toBe(latestVersion());
    conn.close();
  });

  it('存量库降级 schema 兜底：channel_accounts 缺 created_at/updated_at 列也能完成搬迁', () => {
    const raw = openRaw('acct-legacy-min');
    raw.exec('CREATE TABLE channel_accounts (id TEXT PRIMARY KEY, platform TEXT, name TEXT)');
    raw.prepare("INSERT INTO channel_accounts VALUES ('cha_m1', 'Kuaishou', '最小样例')").run();
    raw.pragma('user_version = 4');
    raw.close();

    const conn = new Database(
      path.join(backupDir(), '..', 'acct-legacy-min.db')
    ) as unknown as Database.Database;
    const r = runMigrations(conn);
    expect(r.applied.some((m) => m.version === 5)).toBe(true);
    const rows = conn.prepare('SELECT id, name, status FROM collector_accounts').all() as Array<{
      id: string; name: string; status: string;
    }>;
    expect(rows).toEqual([{ id: 'cha_m1', name: '最小样例', status: 'unverified' }]);
    conn.close();
  });
});
