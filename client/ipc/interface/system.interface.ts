/**
 * IPC 接口定义 · 系统域：通知 / 应用信息 / 窗口 / 对话框 / 文件 / 外链 /
 * 数据生命周期 / 审计 / 备份 / 封面图（主进程侧请求参数与返回类型）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { AppInfo, OpenFileOptions, SaveFileOptions } from '../../shared/contract/common';

export type { AppInfo, OpenFileOptions, SaveFileOptions };

/* ---------- 通知 ---------- */
export interface NotifyPushArgs { title?: string; body?: string }
export type NotifyPushResult = boolean;

/* ---------- 窗口控制 ---------- */
export type WindowIsMaximizedResult = boolean;

/* ---------- 对话框 ---------- */
export type DialogOpenFileArgs = Partial<OpenFileOptions>;
export type DialogOpenFileResult = string[]; // 取消返回 []，选中返回路径数组
export type DialogSaveFileArgs = Partial<SaveFileOptions>;
export type DialogSaveFileResult = string | null; // 取消返回 null

/* ---------- 文件读写 ---------- */
export interface FsReadTextArgs { path: string }
export interface FsWriteTextArgs { path: string; content: string }
export interface FsSaveCoverImageArgs { base64: string }
export type FsSaveCoverImageResult = string; // userData/cover 下的落盘路径
export interface FsReadImageBase64Args { path: string }
export type FsReadImageBase64Result = string; // base64

/* ---------- 外部链接 / 文件管理器 ---------- */
export interface ShellOpenExternalArgs { url: string } // 仅放行 http/https
export interface ShellShowItemInFolderArgs { path: string }

/* ---------- 备份恢复 ---------- */
export interface RestoreBackupArgs { backupFile: string }
export type RestoreBackupResult =
  | { cancelled: true }
  | { cancelled: false; [key: string]: unknown };

/* ---------- 封面图（结果型通道：CoverResult 自带 ok/message，safe 兜底） ---------- */
export interface CoverGenerateArgs { title: string; platformLabel: string }
export type { CoverResult } from '../../services/cover-image';
