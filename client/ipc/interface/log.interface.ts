/**
 * IPC 接口定义 · 运行日志域（v2 全局日志）：log:*（主进程侧）。
 * 原内嵌于 services/log/logger.ts（服务域自注册），8 层架构归位迁入 ipc/。
 */
import type { LogResult, ReadLogsOptions, LogLevel } from '../../services/log/logger';

export type { LogResult, ReadLogsOptions, LogLevel };

/* ---------- 写入 ---------- */
export interface LogWriteArgs {
  level: LogLevel;
  scope: string;
  step: string;
  data?: unknown;
  opId?: string;
  traceId?: string;
  bizId?: string;
}

/* ---------- 读取 ---------- */
export type LogReadArgs = ReadLogsOptions;
export type LogReadResult = string; // 聚合排序后的日志文本
export type LogFilesResult = string[]; // 日志文件名列表
export type LogDirResult = string; // 当前日志目录
