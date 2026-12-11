/**
 * 版本化迁移框架（T-07-004，ADR-0015）
 *
 * 判定：PRAGMA user_version —— 有序迁移注册表 MIGRATIONS，缺失版本逐个执行，
 * 每个迁移独立事务，成功即写回 user_version。禁止只靠手工改库（§8.6）。
 *
 * 收编约定：历史 initSchema（全量建表 + 幂等列探测 + 5 个手工迁移事务 + 表重建）
 * 原样收编为 v1 baseline —— 幂等，存量库与新库都安全。此后的结构变更一律追加
 * v2..vN 迁移条目（不再往 initSchema 里加代码），幂等列探测仅作防御保留。
 *
 * 安全链（fail-closed）：
 *   ① 执行缺失迁移前，对「已有数据的库」做 pre-migrate 加密快照（ADR-0019）
 *   ② 迁移事务内失败 → 回滚 → 抛 MigrationError，user_version 不推进
 *   ③ 调用方（main.ts 启动链）捕获后弹窗报错并退出 —— 禁止半迁移状态继续写库
 */
import { createBackupSync } from './backup';

/** SQLite 连接类型沿用 connection.ts 的 any 约定（better-sqlite3 未装类型包） */
type SqliteDb = any;

export interface Migration {
  version: number;
  name: string;
  /** 幂等：重复执行不产生副作用（IF NOT EXISTS / 列探测 / INSERT OR IGNORE） */
  up: (d: SqliteDb) => void;
}

export class MigrationError extends Error {
  readonly version: number;
  readonly name: string;
  /** 迁移前快照文件（若已生成），供恢复指引 */
  readonly backupFile?: string;

  constructor(version: number, name: string, cause: unknown, backupFile?: string) {
    super(`迁移 v${version}（${name}）失败${backupFile ? `，已生成迁移前备份 ${backupFile}，可恢复后重试` : ''}：${
      cause instanceof Error ? cause.message : String(cause)
    }`);
    this.version = version;
    this.name = name;
    this.backupFile = backupFile;
    this.cause = cause;
  }
}

/**
 * 迁移注册表。v1~v8 / v17~v22 由 sqlite/schema/ 下的迁移模块在模块加载时注册
 * （connection.ts 顶层 import 这三个文件——避免本文件反向 import connection 形成加载期环：
 * migrations → backup → connection）；其余版本由各域模块（collect/db.ts、scheduler/schedule-db.ts
 * 等）自行注册。此后的结构变更在 schema/ 对应模块追加条目（新域则建新模块，经 connection import）。
 */
export const MIGRATIONS: Migration[] = [];

/** 追加迁移条目并按版本号排序（幂等：同版本号重复注册会被拒绝） */
export function registerMigration(m: Migration): void {
  if (MIGRATIONS.some((x) => x.version === m.version)) {
    throw new Error(`迁移版本冲突：v${m.version}（${m.name}）已被占用`);
  }
  MIGRATIONS.push(m);
  MIGRATIONS.sort((a, b) => a.version - b.version);
}

export function latestVersion(): number {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}

function currentUserVersion(d: SqliteDb): number {
  return d.pragma('user_version', { simple: true }) as number;
}

function hasUserTables(d: SqliteDb): boolean {
  const row = d
    .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .get() as { c: number };
  return row.c > 0;
}

export interface MigrationRunResult {
  applied: Array<{ version: number; name: string }>;
  preMigrateBackup?: string;
}

/**
 * 执行缺失迁移（同步，getDb 打开连接后调用）。
 * - 已是最新版本：no-op（每次启动都走这里，开销为一次 pragma 读取）
 * - 有缺失版本且库里有数据：先做 pre-migrate 快照，再逐个迁移
 */
export function runMigrations(d: SqliteDb): MigrationRunResult {
  const latest = latestVersion();
  const current = currentUserVersion(d);
  if (current >= latest) return { applied: [] };

  const pending = MIGRATIONS.filter((m) => m.version > current);

  let preMigrateBackup: string | undefined;
  if (hasUserTables(d)) {
    try {
      preMigrateBackup = createBackupSync('pre-migrate').file;
    } catch {
      // 备份失败不静默放行迁移——fail-closed 同样适用于「没保住退路」
      throw new MigrationError(
        current,
        'pre-migrate-backup',
        new Error('迁移前备份生成失败，拒绝执行迁移（无回退手段不冒险）')
      );
    }
  }

  const applied: Array<{ version: number; name: string }> = [];
  for (const m of pending) {
    try {
      d.transaction(() => {
        m.up(d);
      })();
    } catch (err) {
      // 事务已由 better-sqlite3 自动回滚；user_version 停在当前值，库保持迁移前状态
      throw new MigrationError(m.version, m.name, err, preMigrateBackup);
    }
    d.pragma(`user_version = ${m.version}`);
    applied.push({ version: m.version, name: m.name });
  }

  return { applied, preMigrateBackup };
}
