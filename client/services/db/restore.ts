/**
 * 恢复编排（T-07-008，ADR-0019 §3.3）：备份档 → 解密校验 → 关连接 →
 * 替换 ops.db（原文件改名 .broken 留证）→ 重新打开跑迁移升版。
 *
 * RPO ≤24h / RTO ≤2h（§9 #9 决议）；恢复演练用例（备份→破坏→恢复→校验）
 * 见 test/b2b/restore-drill.test.ts。恢复动作自身落审计（ADR-0018：
 * purge/restore 也审计）——记录写入的是恢复后的库。
 *
 * 调用约束：恢复前应停止巡航等写库任务（主进程确认卡提示）；恢复期间
 * 应用保持运行，getDb() 在编排完成后重新可用，无需强制重启。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { getDb, closeDb, getDbPath } from './connection';
import { latestVersion } from './migrations';
import { restoreBackupTo } from './backup';
import { recordAudit } from './audit';

export interface RestoreResult {
  /** 恢复来源备份档（绝对路径） */
  restoredFrom: string;
  /** 原库留证文件（.broken-<时间戳>） */
  brokenFile: string;
  /** 恢复后迁移升到的 schema 版本 */
  migratedToVersion: number;
}

/**
 * 恢复编排（主进程 IPC async 调用）。
 * 失败路径均不破坏原库：解密校验先于关连接；替换后重开失败时把新库挪走并还原 .broken。
 */
export async function restoreBackupFile(backupFile: string): Promise<RestoreResult> {
  const dbPath = getDbPath();
  if (!fs.existsSync(backupFile)) {
    throw new Error(`备份档不存在：${path.basename(backupFile)}`);
  }

  // ① 解密校验到临时文件（先验证再动原库；密钥不匹配/内容损坏在此抛错）
  const tmpRestored = `${dbPath}.restore-tmp`;
  try { fs.unlinkSync(tmpRestored); } catch { /* 忽略 */ }
  await restoreBackupTo(backupFile, tmpRestored);

  return tmpRestoreApply(backupFile, tmpRestored, dbPath);
}

function tmpRestoreApply(backupFile: string, tmpRestored: string, dbPath: string): RestoreResult {
  // ② 关闭业务连接（WAL/SHM 一并随 close 处理）
  closeDb();

  // ③ 原库改名 .broken 留证（同名旧留证先清掉），WAL/SHM 残留删除（不能与新库混用）
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const brokenFile = `${dbPath}.broken-${stamp}`;
  try { fs.unlinkSync(brokenFile); } catch { /* 无同名留证 */ }
  let renamed = false;
  if (fs.existsSync(dbPath)) {
    fs.renameSync(dbPath, brokenFile);
    renamed = true;
  }
  for (const suffix of ['-wal', '-shm']) {
    try { fs.unlinkSync(dbPath + suffix); } catch { /* 无 WAL 残留 */ }
  }

  // ④ 恢复库就位 + 重开跑迁移
  try {
    fs.renameSync(tmpRestored, dbPath);
    const d = getDb(); // runMigrations 把旧版本库升到当前 schema；失败抛 MigrationError
    const result: RestoreResult = {
      restoredFrom: backupFile,
      brokenFile: renamed ? brokenFile : '',
      migratedToVersion: latestVersion(),
    };
    // ⑤ 恢复动作落审计（写入的是恢复后的库；失败不阻断恢复结果返回）
    recordAudit({
      actor: 'local-user',
      entry: 'tool-view',
      action: 'restore',
      entityType: 'database',
      entityId: path.basename(dbPath),
      afterSummary: {
        restoredFrom: path.basename(backupFile),
        brokenFile: path.basename(result.brokenFile),
        migratedToVersion: result.migratedToVersion,
        tableCount: (d.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").get() as { c: number }).c,
      },
    });
    return result;
  } catch (e) {
    // 恢复失败：把恢复库挪走留证，原库（.broken）还位，保持可回退
    try { fs.renameSync(dbPath, `${dbPath}.restore-failed-${stamp}`); } catch { /* 忽略 */ }
    if (renamed) {
      try { fs.renameSync(brokenFile, dbPath); } catch { /* 尽力还原 */ }
    }
    throw e;
  }
}

/** 恢复确认卡的影响摘要（渲染层/主进程 dialog 共用；§8.7 影响确认） */
export function restoreImpactSummary(backupFile: string): {
  file: string;
  bytes: number;
  exists: boolean;
} {
  let bytes = 0;
  let exists = false;
  try {
    bytes = fs.statSync(backupFile).size;
    exists = true;
  } catch { /* 不存在 */ }
  return { file: path.basename(backupFile), bytes, exists };
}
