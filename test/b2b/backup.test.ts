/**
 * T-07-003（ADR-0019）：备份核心服务单测。
 * 覆盖：加密快照生成与回读、恢复往返（值一致）、损坏/密钥不匹配拒绝、
 *       档位保留数、调度判定（24h/7d/无变更不重复备份）、清点列表。
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import './helpers/mock-electron';
import { getDb, getDbPath } from '../../client/services/sqlite';
import {
  createBackup,
  restoreBackupTo,
  maybeRunScheduledBackups,
  listBackups,
  backupDir,
  __resetBackupForTests,
} from '../../client/services/db/backup';
import { b2bMetaGet, b2bMetaSet } from '../../client/services/db/b2b-tables';

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 864e5);

beforeEach(() => {
  fs.mkdirSync(backupDir(), { recursive: true });
  for (const f of fs.readdirSync(backupDir())) fs.unlinkSync(path.join(backupDir(), f));
  getDb().exec("DELETE FROM b2b_meta WHERE key LIKE 'backup:%'");
  __resetBackupForTests();
});

afterAll(() => {
  // 关闭共享连接，避免 vitest 进程退出悬挂
  try {
    (getDb() as any).close();
  } catch {
    /* 忽略 */
  }
});

function markerTable(): Database.Database {
  // 备份是 ops.db 快照：往一张既有表写哨兵行验证内容一致性
  const d = getDb();
  d.prepare(
    "INSERT OR REPLACE INTO b2b_meta (key, value) VALUES ('backup:test-marker', ?)"
  ).run(`v-${Math.random().toString(36).slice(2)}`);
  return d;
}

function readRestoredMarker(restoredPath: string): string | undefined {
  const rd = new Database(restoredPath, { readonly: true });
  try {
    const row = rd
      .prepare("SELECT value FROM b2b_meta WHERE key = 'backup:test-marker'")
      .get() as { value: string } | undefined;
    return row?.value;
  } finally {
    rd.close();
  }
}

describe('备份快照与加密（ADR-0019）', () => {
  it('daily 备份生成加密档：头部含 MAGIC、内容不是明文 SQLite', async () => {
    markerTable();
    const r = await createBackup('daily');
    expect(fs.existsSync(r.file)).toBe(true);
    expect(r.bytes).toBeGreaterThan(0);
    const head = fs.readFileSync(r.file).subarray(0, 6).toString('utf8');
    expect(head).toBe('ZKBAK1');
    // 不是明文库（SQLite 文件头 16 字节为 "SQLite format 3\0"）
    const raw = fs.readFileSync(r.file).subarray(0, 16);
    expect(raw.toString('utf8')).not.toBe('SQLite format 3\u0000');
    expect(b2bMetaGet('backup:last-daily')).toBeTruthy();
  });

  it('恢复往返：备份后修改数据，恢复文件仍是备份时刻内容', async () => {
    const d = markerTable();
    const markerBefore = (d
      .prepare("SELECT value FROM b2b_meta WHERE key = 'backup:test-marker'")
      .get() as { value: string }).value;
    const r = await createBackup('daily');

    d.prepare(
      "UPDATE b2b_meta SET value = 'changed-after-backup' WHERE key = 'backup:test-marker'"
    ).run();

    const restored = path.join(backupDir(), 'restored-verify.db');
    await restoreBackupTo(r.file, restored);
    expect(readRestoredMarker(restored)).toBe(markerBefore);
    fs.unlinkSync(restored);
  });

  it('损坏文件与非法格式拒绝恢复（GCM auth tag）', async () => {
    markerTable();
    const r = await createBackup('daily');
    const good = fs.readFileSync(r.file);

    // ① 篡改密文段 → auth tag 校验失败
    const tampered = Buffer.from(good);
    tampered[tampered.length - 1] ^= 0xff;
    const badFile = path.join(backupDir(), 'tampered.db.enc');
    fs.writeFileSync(badFile, tampered);
    await expect(restoreBackupTo(badFile, path.join(backupDir(), 'x.db'))).rejects.toThrow(
      /解密失败|密钥不匹配/
    );

    // ② 无备份头
    const noMagic = path.join(backupDir(), 'nomagic.db.enc');
    fs.writeFileSync(noMagic, Buffer.from('plain-text-not-backup'));
    await expect(restoreBackupTo(noMagic, path.join(backupDir(), 'x.db'))).rejects.toThrow(/备份头/);
  });

  it('档位保留数：daily 超 7 份删最旧；pre-migrate 同日多次不覆盖', async () => {
    for (let i = 0; i < 9; i++) {
      await createBackup('daily', { now: day(i - 8) }); // 从最旧到最新
    }
    expect(listBackups().filter((b) => b.kind === 'daily').length).toBe(7);

    const t0 = new Date('2026-11-14T09:00:00');
    const t1 = new Date('2026-11-14T15:00:00');
    const a = await createBackup('pre-migrate', { now: t0 });
    const b = await createBackup('pre-migrate', { now: t1 });
    expect(a.file).not.toBe(b.file);
    expect(fs.existsSync(a.file)).toBe(true);
    expect(fs.existsSync(b.file)).toBe(true);
  });
});

describe('调度判定（每日增量 / 每周全量）', () => {
  it('首次启动：daily + weekly 都生成', async () => {
    markerTable();
    const out = await maybeRunScheduledBackups({ now: new Date('2026-11-14T10:00:00') });
    expect(out.daily).toBeTruthy();
    expect(out.weekly).toBeTruthy();
  });

  it('24h 内且无写变更：不重复备份；有写变更（mtime 晚于上次备份）则补档', async () => {
    const t0 = new Date('2026-11-14T10:00:00');
    await maybeRunScheduledBackups({ now: t0 });

    // 无变更 → 跳过
    const out1 = await maybeRunScheduledBackups({ now: new Date('2026-11-14T20:00:00') });
    expect(out1.daily).toBeUndefined();

    // 写入新数据（mtime 推进晚于 last-daily）→ 到期补档；weekly 首日后 1 天 < 7 天不触发
    markerTable();
    const out2 = await maybeRunScheduledBackups({ now: new Date('2026-11-15T11:00:00') });
    expect(out2.daily).toBeTruthy();
    expect(out2.weekly).toBeUndefined();
  });

  it('weekly 距上次 >7 天触发；daily 到期但从未记录时视为有变更', async () => {
    await maybeRunScheduledBackups({ now: new Date('2026-11-01T10:00:00') });
    const lastWeekly = b2bMetaGet('backup:last-weekly');
    expect(lastWeekly).toBeTruthy();
    markerTable();
    const out = await maybeRunScheduledBackups({ now: new Date('2026-11-09T10:00:00') }); // 8 天后
    expect(out.weekly).toBeTruthy();
    expect(out.daily).toBeTruthy();
  });
});

describe('清点列表（影响确认 UI 用）', () => {
  it('listBackups 返回 kind/bytes/createdAt', async () => {
    await createBackup('daily', { now: new Date('2026-11-13T08:00:00') });
    await createBackup('pre-migrate', { now: new Date('2026-11-14T09:00:00') });
    const items = listBackups();
    expect(items.length).toBe(2);
    const kinds = items.map((i) => i.kind).sort();
    expect(kinds).toEqual(['daily', 'pre-migrate']);
    for (const i of items) {
      expect(i.bytes).toBeGreaterThan(0);
      expect(i.createdAt).toBeTruthy();
      expect(fs.existsSync(path.join(backupDir(), i.file))).toBe(true);
    }
  });
});
