/**
 * IPC 参数校验 · 配置存储域：store:* + secure:*。
 * 边界纪律：key 必填非空字符串；value 任意 JSON（明文键值语义）。
 */
import { reqStr, optStr } from './kit';
import type { StoreGetArgs, StoreSetArgs, StoreRemoveArgs, SecureSetArgs } from '../interface/store.interface';

export const validateStoreGet = (args: unknown): StoreGetArgs => ({ key: reqStr(args, 'key') });
export const validateStoreSet = (args: unknown): StoreSetArgs => ({
  key: reqStr(args, 'key'),
  // value 任意 JSON（含 null），仅要求载荷本身是对象（与其他通道 pick 纪律一致）
  value: args !== null && typeof args === 'object' ? (args as Record<string, unknown>).value : undefined,
});
export const validateStoreRemove = (args: unknown): StoreRemoveArgs => ({ key: reqStr(args, 'key') });
export const validateSecureSet = (args: unknown): SecureSetArgs => ({
  key: reqStr(args, 'key'),
  value: optStr(args, 'value'),
});
