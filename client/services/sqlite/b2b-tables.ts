/**
 * SQLite 数据层 —— B2B 元信息存取。
 * 仅存 B2B 元信息（迁移哨兵/备份水位等内部状态）；B2B 业务表已随 v20 迁移统一 drop
 * （v1 基线 DDL 在 connection.ts 保留，仅为旧库迁移链完整），b2b_meta 是唯一存续表。
 */

import { getDb } from './connection';

/** b2b_meta 读写（迁移哨兵/备份水位等内部状态） */
export function b2bMetaGet(key: string): string | undefined {
  const row = getDb().prepare('SELECT value FROM b2b_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function b2bMetaSet(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO b2b_meta (key, value) VALUES (?, ?)').run(key, value);
}
