/**
 * T-07-008（ADR-0019 §3.3）：恢复演练与恢复编排单测。
 * 演练主线（§11「数据恢复演练」验收）：备份 → 持续写入 → 破坏当前库 →
 * 恢复 → 校验行数与内容哈希一致（备份成功 ≠ 恢复能力，演练通过才算交付）。
 * 另覆盖：恢复动作落审计、恢复后 schema 升到当前版本、损坏档/缺失档拒绝且原库不损。
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import './helpers/mock-electron';
import { app } from 'electron';
import { getDb, closeDb, getDbPath } from '../../client/services/sqlite';
import { createBackupSync, listBackups, type BackupListItem } from '../../client/services/db/backup';
import { restoreBackupFile } from '../../client/services/db/restore';
import { leadUpsert, leadList, leadGet } from '../../client/services/db/leads';
import { auditQuery } from '../../client/services/db/audit';
import { latestVersion } from '../../client/services/db/migrations';

const userDataPath = () => app.getPath('userData');

/** 全域内容指纹（行集 → 稳定 JSON → sha256），演练一致性校验用 */
function leadsFingerprint(): string {
  const rows = leadList({ includeMerged: true })
    .map((r) => ({ id: r.id, name: r.name, phone: r.phone, budget: r.budget, status: r.status }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

beforeEach(() => {
  const d = getDb();
  d.exec(`
    DELETE FROM leads; DELETE FROM audit_log; DELETE FROM b2b_meta;
    DELETE FROM merge_log; DELETE FROM lead_dupes;
  `);
  fs.rmSync(path.join(userDataPath(), 'backups'), { recursive: true, force: true });
});

afterAll(() => {
  try { closeDb(); } catch { /* 忽略 */ }
});

function seedLeads(n: number, prefix: string): void {
  for (let i = 0; i < n; i++) {
    leadUpsert({ id: `${prefix}-${i}`, name: `公司${prefix}${i}`, phone: `1380000${String(i).padStart(4, '0')}`, source: 'manual' });
  }
}

describe('恢复演练主线（备份→写入→破坏→恢复→校验）', () => {
  it('恢复后行数与内容哈希与备份时一致，备份后的增量写入按预期丢失', async () => {
    // ① 基线数据 + 备份
    seedLeads(5, 'base');
    const fpAtBackup = leadsFingerprint();
    const backup = createBackupSync('daily');
    expect(fs.existsSync(backup.file)).toBe(true);

    // ② 持续写入（备份点之后的增量，恢复后应丢失）
    seedLeads(3, 'after');
    expect(leadList({}).length).toBe(8);

    // ③ 破坏当前库：先关连接再覆写文件字节（模拟磁盘损坏）
    closeDb();
    const dbPath = getDbPath();
    fs.writeFileSync(dbPath, Buffer.from('CORRUPTED-HEADER' + 'x'.repeat(2048), 'utf8'));

    // ④ 恢复 + 校验
    const result = await restoreBackupFile(backup.file);
    expect(result.restoredFrom).toBe(backup.file);
    expect(result.brokenFile).toContain('.broken-');
    expect(result.migratedToVersion).toBe(latestVersion());

    // 行数回到备份时刻（8 → 5，增量丢失符合预期）
    expect(leadList({}).length).toBe(5);
    // 内容哈希一致
    expect(leadsFingerprint()).toBe(fpAtBackup);
    // 备份档仍在（listBackups 返回文件名）
    expect(listBackups().some((b: BackupListItem) => b.file === path.basename(backup.file))).toBe(true);
  });

  it('恢复动作落审计（新库内可查 restore 记录）', async () => {
    seedLeads(2, 'aud');
    const backup = createBackupSync('daily');
    seedLeads(1, 'more');
    closeDb();
    fs.writeFileSync(getDbPath(), Buffer.from('broken', 'utf8'));

    await restoreBackupFile(backup.file);

    const rows = auditQuery({ action: 'restore', entityType: 'database' });
    expect(rows.length).toBe(1);
    expect(rows[0].actor).toBe('local-user');
    expect(rows[0].afterSummary.restoredFrom).toBe(path.basename(backup.file));
    expect((rows[0].afterSummary.brokenFile as string)).toContain('.broken-');
    expect((rows[0].afterSummary.tableCount as number)).toBeGreaterThan(5);
  });

  it('备份档损坏（篡改密文）→ 恢复拒绝且原库原样保留', async () => {
    seedLeads(2, 'guard');
    const backup = createBackupSync('daily');
    // 篡改密文中段（auth tag 校验必失败）
    const buf = fs.readFileSync(backup.file);
    buf[buf.length - 10] ^= 0xff;
    fs.writeFileSync(backup.file, buf);

    const fpBefore = leadsFingerprint();
    await expect(restoreBackupFile(backup.file)).rejects.toThrow(/解密失败|损坏/);
    // 原库未被动过（解密校验先于关连接）
    expect(leadsFingerprint()).toBe(fpBefore);
    expect(leadGet('guard-0')).toBeTruthy();
  });

  it('备份档不存在 → 拒绝且原库原样保留', async () => {
    seedLeads(1, 'miss');
    const fpBefore = leadsFingerprint();
    await expect(restoreBackupFile(path.join(userDataPath(), 'backups', 'daily-nope.db.enc')))
      .rejects.toThrow(/不存在/);
    expect(leadsFingerprint()).toBe(fpBefore);
  });
});
