/**
 * IPC 通道常量 · 配置存储域：store:*（明文键值）+ secure:*（加密敏感项）。
 * 单一来源：preload.ts 与 handler/store.handler.ts 均引用本文件，禁止散落字符串。
 */
export const STORE_GET = 'store:get';
export const STORE_SET = 'store:set';
export const STORE_REMOVE = 'store:remove';
export const STORE_KEYS = 'store:keys';
export const STORE_CLEAR = 'store:clear';
export const SECURE_GET = 'secure:get';
export const SECURE_SET = 'secure:set';
export const SECURE_REMOVE = 'secure:remove';
