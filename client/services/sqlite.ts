/**
 * SQLite 数据库服务 —— barrel 转出口（纯机械拆分：原单文件实现按域移至 ./db/，
 * 本文件只负责转出，保持既有 import 方（main.ts、b2b.ts、mining/*、b2b-sites.ts、
 * browse-logger.ts、测试等）的引用路径与导出面完全不变。
 *
 * 依赖方向（单向无环）：
 *   connection ← leads / comment-leads / tickets / contracts / b2b-tables
 *   （v0.4 T-DL-004：运营域 db/ops.ts 已随 schedule_items/publish_records 等表下线删除）
 *   leads → contracts；comment-leads → leads
 */

export { getDb, getDbPath, closeDb } from './db/connection';
export * from './db/backup';
export * from './db/restore';
export * from './db/leads';
export * from './db/lead-dupes';
export * from './db/lead-gate';
export * from './db/comment-leads';
export * from './db/comment-lead-gate';
export * from './db/tickets';
export * from './db/contracts';
export * from './db/b2b-tables';
