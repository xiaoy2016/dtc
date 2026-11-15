/**
 * 采集账号存储（ADR-0021 · T-AC-001）—— collector_accounts 表 CRUD
 *
 * 采集账号 = 平台登录态会话的登记记录：
 * - 不设 credentials：登录态本体在浏览器会话分区 persist:channel-<accountId>
 *   （见 publish/browser/container.ts），数据库只登记登记信息与健康度；
 *   发布凭证概念（safeStorage 加解密/掩码/token 缓存）已随发布域删除
 * - status 三态：connected（已连接）/ unverified（未验证）/ expired（已过期）
 * - 会话健康度 = partition 会话存在性（accounts/index.ts 出口下发 sessionAlive）
 *   + last_checked 最近检查时间
 */
import type {
  AccountStatus,
  CollectorAccount,
  CollectorAccountInput,
} from '../../shared/contract';
import { getDb } from '../sqlite';

export interface CollectorAccountRecord {
  id: string;
  platform: string;
  name: string;
  status: string;
  lastChecked: string | null;
  /** 参与巡航开关（T-AC-010 迁移 v8）：1 启用 / 0 停用 */
  enabled: number;
  createdAt: string;
  updatedAt: string;
}

const COLS = `id, platform, name, status, last_checked AS lastChecked,
             enabled, created_at AS createdAt, updated_at AS updatedAt`;

function newId(): string {
  return `acc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------------ CRUD ------------------------------ */

export function accountList(): CollectorAccount[] {
  const d = getDb();
  const rows = d.prepare(`SELECT ${COLS} FROM collector_accounts ORDER BY created_at DESC`).all();
  return (rows as CollectorAccountRecord[]).map(toApi);
}

export function accountGet(id: string): CollectorAccountRecord | null {
  const d = getDb();
  const row = d.prepare(`SELECT ${COLS} FROM collector_accounts WHERE id = ?`).get(id);
  return (row as CollectorAccountRecord) ?? null;
}

export function accountSave(input: CollectorAccountInput): { id: string } {
  const d = getDb();
  const now = new Date().toISOString();
  const name = input.name.trim();

  if (input.id && accountGet(input.id)) {
    // 更新：仅登记信息（平台/名称）；健康度（status/last_checked）经 updateStatus 推进
    d.prepare(`
      UPDATE collector_accounts SET
        platform   = @platform,
        name       = @name,
        updated_at = @now
      WHERE id = @id
    `).run({ id: input.id, platform: input.platform, name, now });
    return { id: input.id };
  }

  const id = input.id ?? newId();
  d.prepare(`
    INSERT INTO collector_accounts (id, platform, name, status, last_checked, created_at, updated_at)
    VALUES (@id, @platform, @name, 'unverified', NULL, @now, @now)
  `).run({ id, platform: input.platform, name, now });
  return { id };
}

export function accountRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM collector_accounts WHERE id = ?').run(id);
}

export function accountUpdateStatus(
  id: string,
  status: AccountStatus,
  lastChecked?: string
): void {
  const d = getDb();
  d.prepare(
    `UPDATE collector_accounts SET status = ?, last_checked = ?, updated_at = ? WHERE id = ?`
  ).run(status, lastChecked ?? new Date().toISOString(), new Date().toISOString(), id);
}

/** 参与巡航开关（T-AC-010）：仅动 enabled 列，不触碰健康度（status/last_checked） */
export function accountSetEnabled(id: string, enabled: boolean): void {
  const d = getDb();
  d.prepare(
    `UPDATE collector_accounts SET enabled = ?, updated_at = ? WHERE id = ?`
  ).run(enabled ? 1 : 0, new Date().toISOString(), id);
}

/* ------------------------------ 行 → API ------------------------------ */

function toApi(row: CollectorAccountRecord): CollectorAccount {
  return {
    id: row.id,
    platform: row.platform as CollectorAccount['platform'],
    name: row.name,
    status: row.status as AccountStatus,
    lastChecked: row.lastChecked,
    enabled: row.enabled !== 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
