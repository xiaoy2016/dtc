/**
 * SQLite 数据库服务 —— 连接与建表（获客域持久化层）
 *
 * 数据库文件位置：<userData>/ops.db
 * 使用 better-sqlite3（同步 API），适合主进程单次启动的桌面应用。
 *
 * 本文件只承担「连接管理」职责（2026-12-11 拆分，原 1246 行按职责分文件）：
 *   - schema/baseline-schema.ts    基线 schema（v1，ADR-0015 收编）+ v1 注册
 *   - schema/core-migrations.ts    核心域迁移 v2~v8
 *   - schema/flywheel-migrations.ts 飞轮/意图域迁移 v17~v22
 *   - 各域模块（collect/db.ts、scheduler/schedule-db.ts 等）注册各自版本迁移
 * 三个 schema 模块顶层 import 即完成迁移注册，先于任何 getDb() 调用。
 *
 * 表结构总览（最终态以迁移链尾部为准）：
 *   leads / lead_dupes / merge_log — 线索与去重
 *   comment_leads / comment_evidence / lead_followups — 评论线索 / 截图证据 / 跟进
 *   tickets / contracts — 服务工单 / 合同（线索跟进域）
 *   audit_log — 统一审计；b2b_meta — 通用元信息（生命周期/备份水位/迁移哨兵）
 *   capture_* / task_items / dataset / rpa_audit_log / rpa_schedules / campaigns /
 *   source_snapshots / conversion_assessments / action_tasks / flywheel_experience
 * 注：v1 基线中的 collector_accounts 与 b2b_*（浏览/巡航/摘要域）已随 v20 迁移统一 drop
 *   （基线保留它们只为旧库迁移链完整）；（schedule_items / publish_records / content_plans /
 *   ops_plans / ticket_logs 等运营发布域表已随 v0.4 删除，见迁移 v4）
 */

import path from 'node:path';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3');
import { runMigrations } from './migrations';
// 迁移注册（副作用 import：模块加载即把 v1~v8 / v17~v22 条目登记进 MIGRATIONS）
import './schema/baseline-schema';
import './schema/core-migrations';
import './schema/flywheel-migrations';

/**
 * userData 目录解析：
 *   1) 环境变量 ZHIKE_USER_DATA_DIR（测试/诊断用真实目录，非 mock——指向的库就是生产同款
 *      better-sqlite3 文件并跑同款迁移链）；
 *   2) Electron app.getPath('userData')（生产唯一路径）。
 * 惰性 require electron：本模块在 vitest node 环境也被真实加载（去 mock 化），顶层 import electron
 * 会在非 Electron 环境拿到 undefined/字符串导出；惰性取用保证两条环境都拿到真实值。
 */
function resolveUserDataDir(): string {
  const envDir = process.env.ZHIKE_USER_DATA_DIR;
  if (envDir) return envDir;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { app } = require('electron') as { app?: { getPath(name: string): string } };
  if (!app) throw new Error('ZHIKE_USER_DATA_DIR 未设置且不在 Electron 主进程内（无法定位 userData）');
  return app.getPath('userData');
}

/** userData 目录（供 backup 等兄弟模块取真实目录；env 优先，见 resolveUserDataDir 注记） */
export function userDataDir(): string {
  return resolveUserDataDir();
}

// ---------- 单例数据库 ----------

let db: any = null;

/** 获取共享数据库连接（采集账号存储等兄弟模块复用） */
export function getDb() {
  if (db) return db;
  const userDataPath = resolveUserDataDir();
  const dbPath = path.join(userDataPath, 'ops.db');

  // 确保目录存在
  fs.mkdirSync(userDataPath, { recursive: true });

  db = new Database(dbPath);
  // WAL：读写并发不互斥（MCP HTTP / IPC / 调度共用单连接，备份读不阻塞写）
  db.pragma('journal_mode = WAL');
  // WAL 下的推荐档位：NORMAL 只在 checkpoint 时 fsync（FULL 每次提交都 fsync，桌面端收益为零、
  // 写密集采集入库场景白丢性能）；断电最多丢最后一个事务，WAL 本身不损坏。
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  // 迁移/备份/恢复窗口的锁等待兜底：默认 0（立即抛 SQLITE_BUSY），给 5s 退避
  db.pragma('busy_timeout = 5000');

  // 版本化迁移（T-07-004，ADR-0015）：user_version 判定 + 缺失版本事务执行 + 迁移前备份
  runMigrations(db);
  // 启动期一次性 TRUNCATE checkpoint：把 WAL 收敛回主库文件（长时间运行的采集入库不再无限膨胀；
  // 运行期 WAL 由 SQLite 自动被动 checkpoint 兜底）
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* checkpoint 失败不影响使用 */ }
  return db;
}

/**
 * 关闭共享连接并置空单例（T-07-008，ADR-0019 恢复编排用）：
 * 恢复流程须先关连接再替换库文件，下次 getDb() 重新打开并跑迁移。
 */
export function closeDb(): void {
  if (db) {
    try { db.close(); } catch { /* 已损坏的库 close 可能抛错，忽略——单例仍需置空 */ }
    db = null;
  }
}

/** JSON 宽容解析（多域共用小工具：leads / 评论线索 / 工单 / 合同 / B2B 表的行映射） */
export function safeParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ---------- 数据库文件路径（调试用） ----------

export function getDbPath(): string {
  return path.join(resolveUserDataDir(), 'ops.db');
}
