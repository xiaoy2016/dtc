/**
 * IPC core · 平铺参数校验辅助。
 *
 * 背景：IPC 通道入参是 {query:{...}}/{item:{...}} 包装形状（validator/kit.ts 守边界）；
 * MCP 工具入参是平铺形状（Agent 直接传字段）。core 层统一「校验 → service → 结果」，
 * 对平铺形状的必填/枚举校验收口在本文件——错误消息保持工具面契约原文
 * （如「缺少必填参数 taskId」），不套 IPC 前缀。
 */

import { AppError, ERR } from '../../shared/error/errors';

/**
 * 校验失败唯一出口：抛 AppError(IPC_INVALID_ARG)。
 * 消息保持工具面契约原文（如「缺少必填参数 taskId」），不套 IPC 前缀；
 * 错误码经 exception/ 层统一传递（guard → '[CODE]' 前缀 / safe → ok:false 载荷），
 * 渲染层与 MCP 调用方可按 IPC_INVALID_ARG 编程判断参数错误。
 */
export function fail(message: string): never {
  throw new AppError(ERR.IPC_INVALID_ARG, message);
}

function pick(args: Record<string, unknown> | undefined | null, key: string): unknown {
  return args?.[key];
}

/** 必填字符串（trim 后非空），缺失报「缺少必填参数 <key>」 */
export function requireStr(args: Record<string, unknown> | undefined | null, key: string): string {
  const v = pick(args, key);
  if (typeof v !== 'string' || !v.trim()) fail(`缺少必填参数 ${key}`);
  return v.trim();
}

/** 枚举校验：空值跳过，非法报「<name> 仅允许：a / b / c」 */
export function assertEnum(name: string, value: unknown, allowed: readonly string[]): void {
  if (value === undefined || value === null || value === '') return;
  if (!allowed.includes(value as string)) {
    fail(`${name} 仅允许：${allowed.join(' / ')}`);
  }
}

/** 可选字符串（出现则必须为 string） */
export function optStr(args: Record<string, unknown> | undefined | null, key: string): string | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') fail(`${key} 必须为字符串`);
  return v;
}

/** 可选数值（出现则必须为有限数字） */
export function optNum(args: Record<string, unknown> | undefined | null, key: string): number | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${key} 必须为数字`);
  return v;
}

/** 必填布尔（缺失/非 boolean 均报错） */
export function requireBool(args: Record<string, unknown> | undefined | null, key: string): boolean {
  const v = pick(args, key);
  if (typeof v !== 'boolean') fail(`缺少必填参数 ${key}(boolean)`);
  return v;
}
