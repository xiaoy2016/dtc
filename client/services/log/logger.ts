/**
 * Electron 全局日志服务（应用级单例）—— v2 第一步实现。
 *
 * 定位：这是「应用的一条全局日志通道」，不是某个测试自己 new 的 logger。
 *  - Electron 主进程启动时用 app.getPath('userData')/logs 初始化（见 main.ts）；
 *  - 前端经 preload 暴露的 bridge.log.* → IPC → 本服务写盘；
 *  - Electron 内部模块（MCP 工具、db 操作等）直接 import 本服务写盘；
 *  - 测试/诊断用 ZHIKE_LOG_DIR（或 initLogger）指定目录（无 electron 也能跑）。
 *
 * v2 四条硬约束（见 docs/v2/01-日志系统规划.md）：
 *  C1 dev-only：app.isPackaged === true → no-op（一行不写）；非打包的开发/测试环境正常写。
 *  C2 多路并发：进程内由同步 appendFileSync 的临界区保证串行（判重与写在同一个同步块完成，
 *     单线程不会被打断）；跨进程按 role+pid+threadId 分片，各写各的文件，读时聚合排序。
 *  C3 幂等：opId 两级去重 —— 进程内 LRU Set（1 万条）+ 跨进程 SQLite 唯一索引 log_ops
 *     （WAL + busy_timeout + INSERT OR IGNORE），重启/多进程重复调用只写一条。
 *  C4 全局 traceId：AsyncLocalStorage 承载调用链上下文，MCP tools/call 与前端显式 traceId
 *     贯穿整条链；每条日志行尾带 trace=<id> | op=<id>，可按 traceId 过滤聚合。
 */
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { threadId } from 'node:worker_threads';
import { createFileLogger, type FileLogger, type LogLevel } from './file-logger';
import { newTraceId } from '../../shared/trace/trace';

export type { LogLevel, LogEntry } from './file-logger';
export { newTraceId } from '../../shared/trace/trace';

export interface LogResult {
  written: boolean;
  duplicate: boolean;
  opId: string;
  /** 技术层调用链 id（辅助，不是业务验证主线） */
  traceId: string;
  /** 业务实体 id（线索/任务/工单/合同，验证主线） */
  bizId: string;
}

export interface InitLoggerOptions {
  dir?: string;
  prefix?: string;
  /** 进程角色分片：main / renderer / mcp / test（默认 main） */
  role?: 'main' | 'renderer' | 'mcp' | 'test';
  /** 显式开关；打包环境恒为 false（打包判定最高优先） */
  enabled?: boolean;
  maxBytes?: number;
}

export interface ReadLogsOptions {
  /** 技术层辅助：只返回该调用链的日志行（行尾 trace=<id> 匹配） */
  traceId?: string;
  /** 业务验证主线：只返回该业务实体相关的日志行（行尾 biz=<id> 匹配；一个实体一条链） */
  bizId?: string;
}

const DEFAULT_PREFIX = 'zhike';
const MAX_SEEN_OPS = 10_000;

/** 打包 / no-op 环境下的空实现：接口与真实 logger 完全一致，上层无需判空。 */
const NOOP_LOGGER: FileLogger = {
  debug() {}, info() {}, warn() {}, error() {},
  file() { return ''; }, files() { return []; },
};

let instance: FileLogger | null = null;
let currentDir = '';
let basePrefix = DEFAULT_PREFIX;
let enabled = false;
/** 是否显式 initLogger 过。未初始化时 logEvent 为 no-op——避免普通单测无谓写盘。 */
let explicitlyInitialized = false;
let seenOps = new Set<string>();
let autoSeq = 0;
let opsDb: OpsDb | null = null;

/** 调用链上下文：runWithTrace 内的所有日志自动带上同一 traceId。 */
const traceStorage = new AsyncLocalStorage<string>();

/** 当前调用链的 traceId；上下文外返回空串（日志行写 '-'）。 */
export function currentTraceId(): string {
  return traceStorage.getStore() ?? '';
}

/** 在指定调用链上下文执行函数；异步函数同样继承 traceId（AsyncLocalStorage 穿透 await）。 */
export function runWithTrace<T>(traceId: string, fn: () => T): T {
  return traceStorage.run(traceId, fn);
}

/** 日志系统是否启用（测试断言 dev/prod 开关用）。 */
export function isLoggerEnabled(): boolean {
  return enabled;
}

function isPackaged(): boolean {
  try {
    const { app } = require('electron') as { app?: { isPackaged?: boolean } };
    return app?.isPackaged === true;
  } catch {
    return false;
  }
}

/** 三级开关：打包强制关 > 显式指定 > 诊断目录/测试环境 > 开发环境 > 默认关。 */
function resolveEnabled(explicit?: boolean): boolean {
  if (isPackaged()) return false;
  if (explicit !== undefined) return explicit;
  if (process.env.ZHIKE_LOG_DIR) return true;
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') return true;
  if (process.env.NODE_ENV === 'development') return true;
  return false;
}

/** 解析默认日志目录：env 优先 → electron app.getPath('userData') → cwd/logs。 */
function resolveDefaultDir(): string {
  if (process.env.ZHIKE_LOG_DIR) return path.resolve(process.env.ZHIKE_LOG_DIR);
  try {
    const { app } = require('electron') as { app?: { getPath(name: string): string } };
    if (app?.getPath) {
      try { return path.join(app.getPath('userData'), 'logs'); } catch { /* 继续降级 */ }
    }
  } catch { /* 非 electron 环境（node/vitest），降级 */ }
  return path.resolve('logs');
}

/* ------------------------------ 跨进程幂等索引 ------------------------------ */

interface OpsDb {
  /** INSERT OR IGNORE；返回 true 表示新写入，false 表示重复。 */
  insert(opId: string, traceId: string, bizId: string, ts: string): boolean;
  close(): void;
}

/**
 * 日志目录内独立轻量 SQLite 库 log-ops.sqlite（与业务 ops.db 隔离）。
 * 唯一索引 op_id 是跨进程去重依据；trace 索引支撑按调用链查询。
 * 打不开时降级为内存去重，不阻断业务（日志失败不影响功能）。
 */
function openOpsDb(dir: string): OpsDb | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Database = require('better-sqlite3') as new (p: string) => {
      pragma(s: string): void;
      exec(s: string): void;
      prepare(s: string): { run(...args: unknown[]): { changes: number }; all(...args: unknown[]): unknown[] };
      close(): void;
    };
    const db = new Database(path.join(dir, 'log-ops.sqlite'));
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.exec(`
      CREATE TABLE IF NOT EXISTS log_ops (
        op_id    TEXT PRIMARY KEY,
        trace_id TEXT NOT NULL,
        biz_id   TEXT NOT NULL DEFAULT '',
        ts       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_log_ops_trace ON log_ops(trace_id);
    `);
    // 旧库升级：已有 log_ops 表但没有 biz_id 列时补列（CREATE TABLE IF NOT EXISTS 不会加列）
    // 必须在建 biz 索引之前补列，否则旧表上 CREATE INDEX ON log_ops(biz_id) 会抛「no such column」
    try {
      const cols = db.prepare('PRAGMA table_info(log_ops)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'biz_id')) db.exec('ALTER TABLE log_ops ADD COLUMN biz_id TEXT NOT NULL DEFAULT \'\'');
    } catch { /* ignore */ }
    db.exec('CREATE INDEX IF NOT EXISTS idx_log_ops_biz ON log_ops(biz_id);');
    const ins = db.prepare('INSERT OR IGNORE INTO log_ops(op_id, trace_id, biz_id, ts) VALUES(?,?,?,?)');
    return {
      insert(opId, traceId, bizId, ts) { return ins.run(opId, traceId, bizId, ts).changes > 0; },
      close() { try { db.close(); } catch { /* ignore */ } },
    };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[logger] 幂等索引不可用，退化为内存去重:', (err as Error).message);
    return null;
  }
}

/** 生成自动 opId（调用方未传 opId 时不判重，避免合法重复步骤被吞）。 */
function autoOpId(): string {
  return `auto-${++autoSeq}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 判重并登记：显式 opId 走 LRU + SQLite；自动 opId 直接放行。 */
function registerOp(explicitOpId: string | undefined, traceId: string, bizId: string): { opId: string; duplicate: boolean } {
  if (!explicitOpId) return { opId: autoOpId(), duplicate: false };
  if (seenOps.has(explicitOpId)) return { opId: explicitOpId, duplicate: true };
  if (opsDb && !opsDb.insert(explicitOpId, traceId, bizId, new Date().toISOString())) {
    return { opId: explicitOpId, duplicate: true };
  }
  if (seenOps.size >= MAX_SEEN_OPS) {
    const oldest = seenOps.values().next().value;
    if (oldest) seenOps.delete(oldest); // FIFO 淘汰，防内存泄漏
  }
  seenOps.add(explicitOpId);
  return { opId: explicitOpId, duplicate: false };
}

/* ------------------------------ 生命周期 ------------------------------ */

/**
 * 初始化全局日志服务。重复调用会重置实例 / 清空去重集 / 关闭旧索引（测试借切换目录）。
 */
export function initLogger(opts?: InitLoggerOptions): FileLogger {
  opsDb?.close();
  opsDb = null;
  seenOps = new Set<string>();
  explicitlyInitialized = true;
  enabled = resolveEnabled(opts?.enabled);
  basePrefix = opts?.prefix ?? DEFAULT_PREFIX;
  currentDir = path.resolve(opts?.dir ?? resolveDefaultDir());

  if (!enabled) {
    instance = NOOP_LOGGER; // 打包 / 显式关闭：一行不写
    return instance;
  }

  fs.mkdirSync(currentDir, { recursive: true });
  const role = opts?.role ?? 'main';
  const shard = threadId ? `${role}-${process.pid}-t${threadId}` : `${role}-${process.pid}`;
  instance = createFileLogger({
    dir: currentDir,
    prefix: `${basePrefix}-${shard}`,
    maxBytes: opts?.maxBytes,
  });
  opsDb = openOpsDb(currentDir);
  return instance;
}

/** 获取全局单例；未初始化时按默认目录惰性创建。 */
export function getLogger(): FileLogger {
  if (!instance) return initLogger();
  return instance;
}

/** 当前日志目录（IPC log:dir 用；打包返回空串）。 */
export function logDir(): string {
  getLogger();
  return enabled ? currentDir : '';
}

/* ------------------------------ 语义化写日志 ------------------------------ */

/** 写一条语义化日志（全局入口，Electron 内部模块直接调用）。 */
export function logEvent(
  level: LogLevel,
  scope: string,
  step: string,
  data?: unknown,
  opId?: string,
  traceId?: string,
  bizId?: string,
): LogResult {
  const tid = traceId || currentTraceId() || '-';
  const biz = bizId || '-';
  if (!enabled || !explicitlyInitialized) {
    return { written: false, duplicate: false, opId: opId ?? autoOpId(), traceId: tid, bizId: biz };
  }
  const reg = registerOp(opId, tid, biz);
  if (reg.duplicate) return { written: false, duplicate: true, opId: reg.opId, traceId: tid, bizId: biz };

  const logger = getLogger();
  switch (level) {
    case 'DEBUG': logger.debug(scope, step, data, tid, reg.opId, biz); break;
    case 'WARN': logger.warn(scope, step, data, tid, reg.opId, biz); break;
    case 'ERROR': logger.error(scope, step, data, tid, reg.opId, biz); break;
    default: logger.info(scope, step, data, tid, reg.opId, biz);
  }
  return { written: true, duplicate: false, opId: reg.opId, traceId: tid, bizId: biz };
}

/**
 * 从工具入参/结果中提取业务实体 id —— 产品自动写，不依赖测试手写。
 * 业务链主线：线索 id（leadId/commentLeadId）→ 任务 id（taskId）→ 工单 id（ticketId）→ 合同 id（contractId）。
 * 一行可携带多个业务 id（逗号分隔）：如建任务行同时带「线索id + 任务id」，
 * 这样按线索 id 或任务 id 任一聚合，都能查到同一条业务链（traceId 只是技术辅助）。
 */
const BIZ_KEYS = ['leadId', 'commentLeadId', 'taskId', 'ticketId', 'contractId', 'campaignId', 'assessmentId', 'experienceId'] as const;
function extractBizIds(...sources: unknown[]): string {
  const ids: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && v.trim() && !ids.includes(v.trim())) ids.push(v.trim());
  };
  const collect = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const rec = o as Record<string, unknown>;
    for (const k of BIZ_KEYS) add(rec[k]);
    // 批量写线索：result.records[0].id
    const records = rec.records;
    if (Array.isArray(records) && records.length) {
      const first = records[0] as Record<string, unknown> | undefined;
      if (first) add(first.id);
    }
    // 单实体返回：result.id
    add(rec.id);
  };
  sources.forEach(collect);
  return ids.length ? ids.join(',') : '-';
}

/**
 * MCP 工具调用自动记日志（Electron 自己调用 —— 工具层每个 run 前后经此留痕）。
 * 入参与结果都结构化落盘，异常单独记 ERROR；opId/traceId 由 server.ts 从请求解析后传入。
 */
export function logToolCall(
  name: string,
  args: Record<string, unknown>,
  result?: unknown,
  error?: unknown,
  opId?: string,
  traceId?: string,
  bizId?: string,
): LogResult {
  const biz = bizId || extractBizIds(result, args);
  if (error !== undefined) {
    return logEvent('ERROR', 'MCP', `${name} 异常`,
      { args, error: error instanceof Error ? error.message : String(error) }, opId, traceId, biz);
  }
  return logEvent('INFO', 'MCP', `${name} 调用`, { args, result }, opId, traceId, biz);
}

/* ------------------------------ 读回验证 ------------------------------ */

/** 列出全部日志文件（跨 role/pid 分片，供 IPC / 验证读取）。 */
export function listLogFiles(): string[] {
  if (!enabled) return [];
  getLogger();
  try {
    return fs.readdirSync(currentDir)
      .filter((f) => f.startsWith(`${basePrefix}-`) && f.endsWith('.log'))
      .sort();
  } catch {
    return [];
  }
}

/**
 * 读回全部日志文本（跨进程文件聚合，按行首时间戳排序），作为验证依据。
 * 传 traceId 时只返回该调用链的行 —— 用于断言「整链 trace 一致」。
 */
export function readAllLogs(opts?: ReadLogsOptions): string {
  if (!enabled) return '';
  const files = listLogFiles();
  const lines: string[] = [];
  for (const f of files) {
    try {
      const text = fs.readFileSync(path.join(currentDir, f), 'utf-8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        // 业务 id 过滤是主线：同一线索/任务/工单的所有日志聚成一条业务链
        // biz 字段可能是逗号分隔多值（如「线索id,任务id」），命中任一即属于该业务链
        if (opts?.bizId) {
          const m = line.match(/\| biz=([^|]*)/);
          const bizVals = m ? m[1].split(',').map((s) => s.trim()) : [];
          if (!bizVals.includes(opts.bizId)) continue;
        }
        // traceId 仅技术辅助过滤
        if (opts?.traceId && !line.includes(`trace=${opts.traceId}`)) continue;
        lines.push(line);
      }
    } catch { /* 单个文件读取失败不影响其余 */ }
  }
  lines.sort((a, b) => a.slice(0, 23).localeCompare(b.slice(0, 23)));
  return lines.join('\n') + (lines.length ? '\n' : '');
}

/* ------------------------------ IPC ------------------------------ */

// v2 通道装配（log:write/read/files/dir）已按 8 层架构迁至 ipc/handler/log.handler.ts
//（2026-12-11 重构：服务层只保留日志服务本体，IPC 通道统一在 ipc/ 注册）。
// 原 registerLogIpc 已删除；通道契约由 test/ops/scenario-logs.test.ts 改从 handler 侧锁定。
