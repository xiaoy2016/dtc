/**
 * 备份核心服务（T-07-003，ADR-0019）
 *
 * 档位（§9 #9 决议：每日增量 + 每周全量，RPO ≤24h / RTO ≤2h）：
 *   daily       每日增量档 —— 距上次 >24h 且有写变更时生成，保留 7 份
 *   weekly      每周全量档 —— 距上次 >7 天时的下一次启动触发，保留 4 份
 *   pre-migrate 迁移前快照 —— 每次结构迁移前生成（ADR-0015），保留 3 份
 *
 * 「增量」语义 = 只在有写变更的日子产生新档（daily 档本身是完整快照：
 * SQLite 单文件库按页增量收益小、复杂度高，快照 + 变更日判定已满足 RPO）。
 *
 * 安全：备份文件用 AES-256-GCM 加密，密钥 32 字节随机生成后经 secure-store
 * 托管（macOS Keychain / Windows DPAPI），不落明文、不随库导出（§8.7）。
 * 恢复时校验 GCM auth tag，失败即报损坏。
 *
 * 文件格式：MAGIC(6B 'ZKBAK1') + IV(12B) + AUTH TAG(16B) + CIPHERTEXT
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { getDb, getDbPath } from './connection';
import { secureRead, secureSet, secureReadSync, secureSetSync } from '../secure-store';
import { b2bMetaGet, b2bMetaSet } from './b2b-tables';

const MAGIC = Buffer.from('ZKBAK1', 'utf8');
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_SECURE_KEY = 'backup:master-key';
const META_DAILY = 'backup:last-daily';
const META_WEEKLY = 'backup:last-weekly';

export type BackupKind = 'daily' | 'weekly' | 'pre-migrate';

const KEEP: Record<BackupKind, number> = { daily: 7, weekly: 4, 'pre-migrate': 3 };

export interface BackupResult {
  file: string;
  kind: BackupKind;
  bytes: number;
  createdAt: string;
}

export interface BackupListItem {
  file: string;
  kind: BackupKind;
  bytes: number;
  createdAt: string;
}

// ---------- 密钥 ----------

/** 取主密钥（32B）；不存在则生成并托管进 secure-store */
async function getMasterKey(): Promise<Buffer> {
  let raw = await secureRead(KEY_SECURE_KEY);
  if (!raw) {
    raw = crypto.randomBytes(32).toString('base64');
    await secureSet(KEY_SECURE_KEY, raw);
  }
  return keyFromRaw(raw);
}

/** 同步版密钥读取（迁移前备份的同步链路用，ADR-0015） */
function getMasterKeySync(): Buffer {
  let raw = secureReadSync(KEY_SECURE_KEY);
  if (!raw) {
    raw = crypto.randomBytes(32).toString('base64');
    secureSetSync(KEY_SECURE_KEY, raw);
  }
  return keyFromRaw(raw);
}

function keyFromRaw(raw: string): Buffer {
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('备份主密钥长度异常，请清除后重新生成');
  return key;
}

// ---------- 加解密 ----------

function encryptBuffer(plain: Buffer, key: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ct]);
}

function decryptBufferWithKey(enc: Buffer, key: Buffer): Buffer {
  if (enc.length < MAGIC.length + IV_LEN + TAG_LEN + 1 || !enc.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('备份文件格式非法（缺少备份头）');
  }
  const iv = enc.subarray(MAGIC.length, MAGIC.length + IV_LEN);
  const tag = enc.subarray(MAGIC.length + IV_LEN, MAGIC.length + IV_LEN + TAG_LEN);
  const ct = enc.subarray(MAGIC.length + IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new Error('备份文件解密失败：内容损坏或密钥不匹配');
  }
}

// ---------- 路径与命名 ----------

export function backupDir(): string {
  return path.join(app.getPath('userData'), 'backups');
}

function stampFor(kind: BackupKind, now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  if (kind === 'pre-migrate') {
    // 同日可能多次迁移，带时间戳防覆盖
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${y}${m}${d}-${hh}${mm}${ss}`;
  }
  return `${y}${m}${d}`;
}

function fileNameFor(kind: BackupKind, now: Date): string {
  return `${kind}-${stampFor(kind, now)}.db.enc`;
}

function listByKind(kind: BackupKind): string[] {
  try {
    return fs
      .readdirSync(backupDir())
      .filter((f) => f.startsWith(`${kind}-`) && f.endsWith('.db.enc'))
      .sort()
      .reverse(); // 名称字典序 = 时间序（新→旧）
  } catch {
    return [];
  }
}

/** 清点备份（影响确认与恢复入口 UI 用） */
export function listBackups(): BackupListItem[] {
  const items: BackupListItem[] = [];
  for (const kind of Object.keys(KEEP) as BackupKind[]) {
    for (const file of listByKind(kind)) {
      const p = path.join(backupDir(), file);
      try {
        const st = fs.statSync(p);
        items.push({
          file,
          kind,
          bytes: st.size,
          createdAt: st.mtime.toISOString(),
        });
      } catch {
        /* 并发删除时忽略 */
      }
    }
  }
  return items;
}

/** 档位保留：超出 KEEP 数量的旧档按名称（时间）删除 */
function pruneKind(kind: BackupKind): number {
  const files = listByKind(kind);
  let removed = 0;
  for (const file of files.slice(KEEP[kind])) {
    try {
      fs.unlinkSync(path.join(backupDir(), file));
      removed++;
    } catch {
      /* 忽略 */
    }
  }
  return removed;
}

// ---------- 变更判定（增量语义） ----------

/** ops.db 及 WAL/SHM 的最新写入时间（任一变化即视为有写变更） */
function dbTouchTime(): number {
  const base = getDbPath();
  let latest = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      latest = Math.max(latest, fs.statSync(base + suffix).mtimeMs);
    } catch {
      /* 文件不存在则跳过 */
    }
  }
  return latest;
}

function hasDataChangedSince(iso: string | undefined): boolean {
  if (!iso) return true; // 首次无记录 → 视为有变更
  return dbTouchTime() > Date.parse(iso);
}

// ---------- 备份 ----------

/** 加密落盘 + 档位保留 + 水位记录（async/sync 两版共用） */
function writeEncryptedBackup(
  plain: Buffer,
  kind: BackupKind,
  now: Date,
  key: Buffer
): { file: string; bytes: number } {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const enc = encryptBuffer(plain, key);
  const file = path.join(dir, fileNameFor(kind, now));
  fs.writeFileSync(file, enc);
  pruneKind(kind);
  const metaKey = kind === 'daily' ? META_DAILY : kind === 'weekly' ? META_WEEKLY : null;
  if (metaKey) b2bMetaSet(metaKey, now.toISOString());
  return { file, bytes: enc.length };
}

/**
 * 生成备份快照：db.backup（WAL 安全）→ 读出 → AES-256-GCM 加密落盘。
 * 同档同日重复备份覆盖旧档（文件名即幂等键）。
 */
export async function createBackup(
  kind: BackupKind,
  opts?: { now?: Date }
): Promise<BackupResult> {
  const now = opts?.now ?? new Date();
  const dir = backupDir();
  await fsp.mkdir(dir, { recursive: true });

  const key = await getMasterKey();

  // 先落明文临时文件，加密后立即删除
  const tmpPlain = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
  try {
    await getDb().backup(tmpPlain);
    const plain = await fsp.readFile(tmpPlain);
    const { file, bytes } = writeEncryptedBackup(plain, kind, now, key);
    return { file, kind, bytes, createdAt: now.toISOString() };
  } finally {
    await fsp.unlink(tmpPlain).catch(() => undefined);
  }
}

/**
 * 同步版备份（`VACUUM INTO` 一致性快照，WAL 安全）。
 * 供 SQLite 迁移链路（同步、无法 await）使用——迁移前备份（ADR-0015）。
 */
export function createBackupSync(kind: BackupKind, opts?: { now?: Date }): BackupResult {
  const now = opts?.now ?? new Date();
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });

  const key = getMasterKeySync();
  const tmpPlain = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
  try {
    getDb().exec(`VACUUM INTO '${tmpPlain.replace(/'/g, "''")}'`);
    const plain = fs.readFileSync(tmpPlain);
    const { file, bytes } = writeEncryptedBackup(plain, kind, now, key);
    return { file, kind, bytes, createdAt: now.toISOString() };
  } finally {
    try { fs.unlinkSync(tmpPlain); } catch { /* 忽略 */ }
  }
}

/**
 * 调度入口（启动链路调用）：按决议档位检查是否到期。
 * daily：距上次 >24h 且有写变更；weekly：距上次 >7 天。
 */
export async function maybeRunScheduledBackups(
  opts?: { now?: Date }
): Promise<{ daily?: BackupResult; weekly?: BackupResult }> {
  const now = opts?.now ?? new Date();
  const out: { daily?: BackupResult; weekly?: BackupResult } = {};

  const lastDaily = b2bMetaGet(META_DAILY);
  const dailyDue =
    !lastDaily || Date.parse(now.toISOString()) - Date.parse(lastDaily) >= 24 * 3600e3;
  if (dailyDue && hasDataChangedSince(lastDaily)) {
    out.daily = await createBackup('daily', { now });
  }

  const lastWeekly = b2bMetaGet(META_WEEKLY);
  const weeklyDue =
    !lastWeekly || Date.parse(now.toISOString()) - Date.parse(lastWeekly) >= 7 * 24 * 3600e3;
  if (weeklyDue) {
    out.weekly = await createBackup('weekly', { now });
  }

  return out;
}

// ---------- 恢复 ----------

/**
 * 解密备份到目标路径（T-07-008 restore 编排用：调用方负责关连接 → 替换 → 重启迁移）。
 * 密钥不匹配 / 内容损坏时抛错（GCM auth tag 校验）。
 */
export async function restoreBackupTo(encFile: string, destPath: string): Promise<void> {
  const enc = await fsp.readFile(encFile);
  const key = await getMasterKey();
  const plain = decryptBufferWithKey(enc, key);
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  await fsp.writeFile(destPath, plain);
}

/** 测试钩子：重置模块级密钥缓存（当前无内存缓存，保留以对齐其他服务的测试约定） */
export function __resetBackupForTests(): void {
  /* 密钥经 secure-store 落盘，测试隔离靠临时 userData 目录 */
}
