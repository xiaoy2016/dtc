/**
 * IPC 接口定义 · 配置存储域：store:* + secure:* 的请求参数与返回类型（主进程侧）。
 * 渲染层 BridgeApi 契约仍在 shared/contract.ts（StoreApi / SecureStoreApi），两侧共用本文件类型。
 */
import type { StoreApi, SecureStoreApi } from '../../shared/contract/common';

export type { StoreApi, SecureStoreApi };

/* ---------- store:*（明文键值） ---------- */
export interface StoreGetArgs { key: string }
export interface StoreSetArgs { key: string; value: unknown }
export interface StoreRemoveArgs { key: string }
/* 返回类型：store.get → unknown | null；set/remove/keys/clear → void / string[] */

/* ---------- secure:*（加密敏感项） ---------- */
export interface SecureGetArgs { key: string }
export interface SecureSetArgs { key: string; value?: string }
export interface SecureRemoveArgs { key: string }
/** secure:get 返回 { configured, preview }，preview 为首2+尾2掩码，永不回传明文 */
export interface SecureGetResult { configured: boolean; preview: string }
