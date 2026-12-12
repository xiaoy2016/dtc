/**
 * IPC 参数校验 · 运行日志域（v2 全局日志）：log:*。
 * 边界纪律：level 必须为四级别枚举；scope/step 必填非空。
 */
import { reqStr, reqEnum, optObj, optStr } from './kit';
import type { LogWriteArgs, LogReadArgs } from '../interface/log.interface';

const LOG_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;

export const validateLogWrite = (args: unknown): LogWriteArgs => ({
  level: reqEnum(args, 'level', LOG_LEVELS) as LogWriteArgs['level'],
  scope: reqStr(args, 'scope'),
  step: reqStr(args, 'step'),
  data: (args as Record<string, unknown> | null)?.data,
  opId: optStr(args, 'opId'),
  traceId: optStr(args, 'traceId'),
  bizId: optStr(args, 'bizId'),
});

export const validateLogRead = (args: unknown): LogReadArgs => optObj(args, 'opts') ?? {};
