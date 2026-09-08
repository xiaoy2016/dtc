/**
 * 渠道账号存储 —— channel_accounts 表 CRUD 与凭证加解密
 *
 * 安全模型：
 * - 明文凭证只在保存入参中出现一次，落库前经 Electron safeStorage 加密
 *   （macOS Keychain / Windows DPAPI / Linux libsecret）
 * - 渲染层只拿到掩码预览（credentialPreview），永远不回传明文
 * - 平台 API 调用全部在主进程完成
 */
import { safeStorage } from 'electron';
import type {
  ChannelAccount,
  ChannelAccountInput,
  ChannelAccountStatus,
} from '../../shared/contract';
import { getDb } from '../sqlite';

export interface ChannelAccountRecord {
  id: string;
  platform: string;
  name: string;
  mode: string;
  /** 加密后的凭证（enc:<base64> / plain:<base64>） */
  credentials: string;
  tokenCache: string | null;
  status: string;
  lastChecked: string | null;
  createdAt: string;
  updatedAt: string;
}

const COLS = `id, platform, name, mode, credentials, token_cache AS tokenCache,
             status, last_checked AS lastChecked,
             created_at AS createdAt, updated_at AS updatedAt`;

function newId(): string {
  return `cha_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------------ 加解密 ------------------------------ */

function encryptCredentials(plain: Record<string, string>): string {
  const json = JSON.stringify(plain);
  if (safeStorage.isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(json).toString('base64')}`;
  }
  // 环境不支持 safeStorage（部分 Linux）时明文兜底，加前缀便于识别
  return `plain:${Buffer.from(json, 'utf-8').toString('base64')}`;
}

function decryptCredentials(stored: string): Record<string, string> {
  try {
    if (stored.startsWith('enc:')) {
      const buf = Buffer.from(stored.slice(4), 'base64');
      return JSON.parse(safeStorage.decryptString(buf));
    }
    if (stored.startsWith('plain:')) {
      return JSON.parse(Buffer.from(stored.slice(6), 'base64').toString('utf-8'));
    }
    return {};
  } catch {
    return {};
  }
}

/** 凭证掩码：保留首 2 位 + 尾 2 位，中间打码；过短则全打码 */
export function maskValue(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return '••••••';
  return `${value.slice(0, 2)}${'•'.repeat(Math.min(8, value.length - 4))}${value.slice(-2)}`;
}

/* ------------------------------ CRUD ------------------------------ */

export function accountList(): ChannelAccount[] {
  const d = getDb();
  const rows = d.prepare(`SELECT ${COLS} FROM channel_accounts ORDER BY created_at DESC`).all();
  return (rows as ChannelAccountRecord[]).map(toApi);
}

export function accountGet(id: string): ChannelAccountRecord | null {
  const d = getDb();
  const row = d.prepare(`SELECT ${COLS} FROM channel_accounts WHERE id = ?`).get(id);
  return (row as ChannelAccountRecord) ?? null;
}

/** 读取明文凭证（仅主进程内部使用） */
export function accountCredentials(id: string): Record<string, string> {
  const row = accountGet(id);
  if (!row) return {};
  return decryptCredentials(row.credentials);
}

export function accountSave(input: ChannelAccountInput): { id: string } {
  const d = getDb();
  const now = new Date().toISOString();

  // 更新：未提供的凭证字段保留旧值（掩码回显时不覆盖）
  let merged = { ...input.credentials };
  if (input.id) {
    const old = accountCredentials(input.id);
    for (const key of Object.keys(old)) {
      if (!merged[key] || isMasked(merged[key])) merged[key] = old[key];
    }
  }
  // 过滤空值
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(merged)) {
    if (v && v.trim()) cleaned[k] = v.trim();
  }

  const id = input.id ?? newId();
  d.prepare(`
    INSERT INTO channel_accounts
      (id, platform, name, mode, credentials, token_cache, status, last_checked, created_at, updated_at)
    VALUES
      (@id, @platform, @name, @mode, @credentials, NULL, 'unverified', NULL, @now, @now)
    ON CONFLICT(id) DO UPDATE SET
      platform     = excluded.platform,
      name         = excluded.name,
      mode         = excluded.mode,
      credentials  = excluded.credentials,
      token_cache  = NULL,
      status       = 'unverified',
      last_checked = NULL,
      updated_at   = excluded.updated_at
  `).run({
    id,
    platform: input.platform,
    name: input.name.trim(),
    mode: input.mode,
    credentials: encryptCredentials(cleaned),
    now,
  });
  return { id };
}

/** 输入值是否为掩码回显（包含连续 •） */
function isMasked(value: string): boolean {
  return value.includes('•');
}

export function accountRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM channel_accounts WHERE id = ?').run(id);
}

export function accountUpdateStatus(
  id: string,
  status: ChannelAccountStatus,
  lastChecked?: string
): void {
  const d = getDb();
  d.prepare(
    `UPDATE channel_accounts SET status = ?, last_checked = ?, updated_at = ? WHERE id = ?`
  ).run(status, lastChecked ?? new Date().toISOString(), new Date().toISOString(), id);
}

/* ------------------------------ token 缓存 ------------------------------ */

interface CachedToken {
  token: string;
  expiresAt: number;
}

/** 读取缓存的 access_token（有效期外返回 null） */
export function getTokenCache(id: string): CachedToken | null {
  const row = accountGet(id);
  if (!row?.tokenCache) return null;
  try {
    const cached = JSON.parse(row.tokenCache) as CachedToken;
    if (cached.token && cached.expiresAt > Date.now() + 60_000) return cached;
    return null;
  } catch {
    return null;
  }
}

/** 写入 token 缓存（内存态字段，跟随账号更新/删除而重置） */
export function setTokenCache(id: string, token: string, expiresInSeconds: number): void {
  const d = getDb();
  const cached: CachedToken = { token, expiresAt: Date.now() + expiresInSeconds * 1000 };
  d.prepare('UPDATE channel_accounts SET token_cache = ? WHERE id = ?').run(
    JSON.stringify(cached),
    id
  );
}

/* ------------------------------ 行 → API ------------------------------ */

function toApi(row: ChannelAccountRecord): ChannelAccount {
  const creds = decryptCredentials(row.credentials);
  const preview: Record<string, string> = {};
  for (const [k, v] of Object.entries(creds)) {
    preview[k] = maskValue(v);
  }
  return {
    id: row.id,
    platform: row.platform as ChannelAccount['platform'],
    name: row.name,
    mode: row.mode as ChannelAccount['mode'],
    credentialPreview: preview,
    status: row.status as ChannelAccountStatus,
    lastChecked: row.lastChecked,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
