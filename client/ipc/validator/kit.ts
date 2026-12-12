/**
 * IPC · 参数校验工具箱 —— 渲染层入参的运行时校验收口（8 层架构 validator/）。
 *
 * 背景：全部通道此前靠 TS 编译期类型 + `as` 强转，渲染层传 null/undefined/错类型
 * 会一路穿到 db 层才炸（或静默写脏数据）。本工具箱在 handler 入口做边界校验。
 *
 * 纪律（分层校验，不越位）：
 *   - 本层只校验「IPC 边界」：必填项存在、顶层类型正确、枚举值合法；
 *   - 实体深层结构（LeadInsertInput 等业务字段约束）由 service/db 层校验，
 *     这里校验通过后仍以类型断言收窄——断言的前提是本层已确认顶层形状；
 *   - 全部失败抛 AppError(IPC_INVALID_ARG)，经 exception/ 层统一转码。
 */
import { AppError, ERR } from '../../shared/error/errors';

function invalid(what: string): never {
  throw new AppError(ERR.IPC_INVALID_ARG, `IPC 参数非法：${what}`);
}

function pick(args: unknown, key: string): unknown {
  if (args === null || args === undefined || typeof args !== 'object') {
    invalid(`${key}（载荷不是对象）`);
  }
  return (args as Record<string, unknown>)[key];
}

/** 必填字符串（trim 后非空） */
export function reqStr(args: unknown, key: string): string {
  const v = pick(args, key);
  if (typeof v !== 'string' || !v.trim()) invalid(`${key} 必须为非空字符串`);
  return v;
}

/** 可选字符串：缺省/undefined 返回 undefined，出现则必须是字符串 */
export function optStr(args: unknown, key: string): string | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') invalid(`${key} 必须为字符串`);
  return v;
}

/** 可选数值：缺省返回 undefined，出现则必须是有限数字 */
export function optNum(args: unknown, key: string): number | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) invalid(`${key} 必须为数字`);
  return v;
}

/** 可选布尔：缺省返回 undefined，出现则必须是 boolean */
export function optBool(args: unknown, key: string): boolean | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') invalid(`${key} 必须为布尔值`);
  return v;
}

/** 必填枚举字符串 */
export function reqEnum(args: unknown, key: string, allowed: readonly string[]): string {
  const v = reqStr(args, key);
  if (!allowed.includes(v)) invalid(`${key} 仅允许 ${allowed.join(' / ')}`);
  return v;
}

/** 可选枚举字符串：缺省返回 undefined */
export function optEnum(args: unknown, key: string, allowed: readonly string[]): string | undefined {
  const v = optStr(args, key);
  if (v === undefined) return undefined;
  if (!allowed.includes(v)) invalid(`${key} 仅允许 ${allowed.join(' / ')}`);
  return v;
}

/** 必填对象（返回原引用，深层结构由 service/db 层校验） */
export function reqObj<T = Record<string, unknown>>(args: unknown, key: string): T {
  const v = pick(args, key);
  if (v === null || typeof v !== 'object' || Array.isArray(v)) invalid(`${key} 必须为对象`);
  return v as T;
}

/** 可选对象：缺省返回 undefined */
export function optObj<T = Record<string, unknown>>(args: unknown, key: string): T | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) invalid(`${key} 必须为对象`);
  return v as T;
}

/** 必填数组（非空可选控制） */
export function reqArr<T = unknown>(args: unknown, key: string, allowEmpty = false): T[] {
  const v = pick(args, key);
  if (!Array.isArray(v)) invalid(`${key} 必须为数组`);
  if (!allowEmpty && v.length === 0) invalid(`${key} 不能为空数组`);
  return v as T[];
}

/** 可选数组：缺省返回 undefined */
export function optArr<T = unknown>(args: unknown, key: string): T[] | undefined {
  const v = pick(args, key);
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) invalid(`${key} 必须为数组`);
  return v as T[];
}
