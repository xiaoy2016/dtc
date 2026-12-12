/**
 * IPC 参数校验 · 系统域：通知/窗口/对话框/文件/外链/生命周期/备份。
 * 边界纪律：shell.openExternal 仅放行 http/https（防任意协议拉起外部处理程序）。
 */
import { reqStr, optStr, optObj } from './kit';
import { AppError, ERR } from '../../shared/error/errors';
import type {
  NotifyPushArgs,
  DialogOpenFileArgs,
  DialogSaveFileArgs,
  FsReadTextArgs,
  FsWriteTextArgs,
  FsSaveCoverImageArgs,
  FsReadImageBase64Args,
  ShellOpenExternalArgs,
  ShellShowItemInFolderArgs,
  RestoreBackupArgs,
  CoverGenerateArgs,
} from '../interface/system.interface';

export const validateNotifyPush = (args: unknown): NotifyPushArgs => ({
  title: optStr(args, 'title'),
  body: optStr(args, 'body'),
});

/* ---------- 对话框（选项整体透传，Electron 自身兜底） ---------- */
export const validateDialogOpenFile = (args: unknown): DialogOpenFileArgs =>
  optObj(args, 'options') ?? {};
export const validateDialogSaveFile = (args: unknown): DialogSaveFileArgs =>
  optObj(args, 'options') ?? {};

/* ---------- 文件读写 ---------- */
export const validateFsReadText = (args: unknown): FsReadTextArgs => ({ path: reqStr(args, 'path') });
export const validateFsWriteText = (args: unknown): FsWriteTextArgs => ({
  path: reqStr(args, 'path'),
  content: reqStr(args, 'content'),
});
export const validateFsSaveCoverImage = (args: unknown): FsSaveCoverImageArgs => ({
  base64: reqStr(args, 'base64'),
});
export const validateFsReadImageBase64 = (args: unknown): FsReadImageBase64Args => ({
  path: reqStr(args, 'path'),
});

/* ---------- 外部链接：仅放行 http/https ---------- */
export const validateShellOpenExternal = (args: unknown): ShellOpenExternalArgs => {
  const url = reqStr(args, 'url');
  if (!/^https?:\/\//.test(url)) {
    throw new AppError(ERR.IPC_INVALID_ARG, `shell:openExternal 仅放行 http/https，收到 ${url.slice(0, 40)}`);
  }
  return { url };
};
export const validateShellShowItemInFolder = (args: unknown): ShellShowItemInFolderArgs => ({
  path: reqStr(args, 'path'),
});

/* ---------- 封面图 ---------- */
export const validateCoverGenerate = (args: unknown): CoverGenerateArgs => ({
  title: reqStr(args, 'title'),
  platformLabel: optStr(args, 'platformLabel') ?? '',
});

/* ---------- 备份恢复 ---------- */
export const validateRestoreBackup = (args: unknown): RestoreBackupArgs => ({
  backupFile: reqStr(args, 'backupFile'),
});
