/**
 * 独立文件日志系统（不依赖 electron / 数据库 / 任何第三方库）。
 *
 * 与 audit_log 表的分工：
 *   - audit_log   = 业务审计（append-only 结构化执行链，供产品查询）
 *   - file-logger = 运行/测试日志（落盘文件，按日期 + 大小滚动，供人直接读）
 *
 * 滚动策略：
 *   - 按日期：每天一个主文件 `<prefix>-YYYY-MM-DD.log`
 *   - 按大小：单文件超过 maxBytes（默认 1MB）追加 `-part1`、`-part2` …
 *
 * 写入：同步 append（不丢日志、顺序稳定）；异常不外抛（日志失败不阻断业务）。
 */
import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface FileLoggerOptions {
  /** 日志目录（不存在自动创建） */
  dir: string;
  /** 文件名前缀，默认 'app' */
  prefix?: string;
  /** 单文件最大字节数，超过滚动 part，默认 1MB */
  maxBytes?: number;
  /** 注入时钟（测试用），默认 new Date() */
  now?: () => Date;
}

export interface LogEntry {
  level: LogLevel;
  /** 场景/模块名，如 S1-飞轮全链 */
  scope: string;
  /** 步骤描述 */
  step: string;
  /** 结构化数据（对象会 JSON 序列化） */
  data?: unknown;
  /** 全局调用链 id（同一用户旅程/MCP 调用链共享，行尾 trace= 字段）——技术层辅助 */
  traceId?: string;
  /** 逻辑操作幂等键（行尾 op= 字段） */
  opId?: string;
  /** 业务实体 id（线索/任务/工单/合同，行尾 biz= 字段）——业务链验证主线 */
  bizId?: string;
}

function dateStamp(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function timeStamp(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

/**
 * 创建文件日志器。每次调用创建独立实例；同目录同前缀多实例共享滚动文件（append 语义）。
 */
export function createFileLogger(opts: FileLoggerOptions) {
  const dir = path.resolve(opts.dir);
  const prefix = opts.prefix ?? 'app';
  const maxBytes = opts.maxBytes ?? 1024 * 1024;
  const now = opts.now ?? (() => new Date());

  let lastFile = '';
  let lastPart = 0;

  /** 解析当前应写入的文件：主文件 + 超限滚动 part */
  function currentFile(d: Date): string {
    const base = path.join(dir, `${prefix}-${dateStamp(d)}.log`);
    if (base !== lastFile) {
      // 跨天：重新探测已有 part
      lastFile = base;
      lastPart = 0;
      for (let p = 1; ; p++) {
        const pf = `${base.slice(0, -4)}-part${p}.log`;
        if (fs.existsSync(pf)) lastPart = p;
        else break;
      }
    }
    let target = lastPart === 0 ? base : `${base.slice(0, -4)}-part${lastPart}.log`;
    try {
      if (fs.statSync(target).size >= maxBytes) {
        lastPart += 1;
        target = `${base.slice(0, -4)}-part${lastPart}.log`;
      }
    } catch {
      /* 文件不存在，用主文件 */
    }
    return target;
  }

  /** 写一条日志。绝不抛异常（日志失败不阻断业务）。 */
  function log(entry: LogEntry): void {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const d = now();
      const file = currentFile(d);
      const dataStr = entry.data === undefined
        ? ''
        : ` | ${typeof entry.data === 'string' ? entry.data : JSON.stringify(entry.data)}`;
      // v2 日志行格式：... | biz=<业务id> | trace=<traceId> | op=<opId>（缺字段写 '-'，保证断言解析稳定）
      // biz 是业务链验证主线（线索id→任务id→工单id→合同id）；trace/op 是技术层辅助与幂等。
      const bizStr = ` | biz=${entry.bizId ?? '-'}`;
      const traceStr = ` | trace=${entry.traceId ?? '-'}`;
      const opStr = ` | op=${entry.opId ?? '-'}`;
      const line = `${dateStamp(d)} ${timeStamp(d)} | ${entry.level.padEnd(5)} | ${entry.scope} | ${entry.step}${dataStr}${bizStr}${traceStr}${opStr}\n`;
      fs.appendFileSync(file, line, 'utf-8');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[file-logger] 写入失败:', (err as Error).message);
    }
  }

  return {
    debug(scope: string, step: string, data?: unknown, traceId?: string, opId?: string, bizId?: string) { log({ level: 'DEBUG', scope, step, data, traceId, opId, bizId }); },
    info(scope: string, step: string, data?: unknown, traceId?: string, opId?: string, bizId?: string) { log({ level: 'INFO', scope, step, data, traceId, opId, bizId }); },
    warn(scope: string, step: string, data?: unknown, traceId?: string, opId?: string, bizId?: string) { log({ level: 'WARN', scope, step, data, traceId, opId, bizId }); },
    error(scope: string, step: string, data?: unknown, traceId?: string, opId?: string, bizId?: string) { log({ level: 'ERROR', scope, step, data, traceId, opId, bizId }); },
    /** 当前日志文件路径（便于测试/调用方读取验证） */
    file(): string { return currentFile(now()); },
    /** 列出现有日志文件（按名称排序） */
    files(): string[] {
      try {
        return fs.readdirSync(dir).filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.log')).sort();
      } catch {
        return [];
      }
    },
  };
}

export type FileLogger = ReturnType<typeof createFileLogger>;
