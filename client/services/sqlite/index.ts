/**
 * SQLite 数据库服务 —— 统一文件夹与转出口。
 *
 * 目录结构：本文件夹（client/services/sqlite/）承载全部 SQLite 数据访问实现，
 * 每个业务域一个文件；外部统一从本入口 import（'./services/sqlite'），
 * 也可按域直接引用（'./services/sqlite/lifecycle' 等，测试常用）。
 *
 * 依赖方向（单向无环）：
 *   connection ← leads / comment-leads / tickets / contracts / b2b-tables（仅 meta）
 *   （v0.4 T-DL-004：运营域 ops.ts 已随 schedule_items/publish_records 等表下线删除）
 *   leads → contracts；comment-leads → leads
 *
 * 域文件速览：
 *   connection      连接单例、迁移触发、safeParse/工具
 *   migrations      结构迁移注册表（fail-closed，pre-migrate 备份）
 *   leads           线索 CRUD
 *   lead-dupes      重复线索队 + 合并日志
 *   lead-gate       FR-E9 去重网关（insert/queued/autoMerged 三态）
 *   comment-leads   评论线索 CRUD + 原子导入
 *   comment-lead-gate 评论线索入库前门控
 *   tickets / contracts 工单 / 合同（状态机推进）
 *   backup / restore  备份档生成与恢复（ADR-0019）
 *   lifecycle       数据生命周期清理（ADR-0016）
 *   audit           审计日志（含 PII 脱敏）
 *   action-tasks / campaigns 飞轮任务 / 获客意图
 *   b2b-tables      meta KV（调度游标等）
 */

export { getDb, getDbPath, closeDb } from './connection';
export * from './backup';
export * from './restore';
export * from './leads';
export * from './lead-dupes';
export * from './lead-gate';
export * from './comment-leads';
export * from './tickets';
export * from './contracts';
export * from './b2b-tables';
export * from './action-tasks';
export * from './campaigns';
export * from './strategy-steps';
export * from './flywheel';
