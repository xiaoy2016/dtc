/**
 * IPC Handler · 系统域：通知、应用信息、窗口控制、原生对话框、文件读写、外部链接、
 * 数据生命周期/审计/备份恢复、封面图生成。
 *
 * 主窗引用通过 getMainWindow getter 注入（main.ts 持有 mainWindow，
 * A-1 修复后窗口销毁会置 null，getter 保证拿到的是最新状态）。
 * 组装顺序（8 层）：channel 常量 → validator 校验 → service/services → exception 收口。
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  shell,
} from 'electron';
import {
  NOTIFY_PUSH, APP_INFO, APP_HEALTH, APP_DB_INFO,
  WINDOW_MINIMIZE, WINDOW_TOGGLE_MAXIMIZE, WINDOW_CLOSE, WINDOW_IS_MAXIMIZED,
  DIALOG_OPEN_FILE, DIALOG_SAVE_FILE,
  FS_READ_TEXT, FS_WRITE_TEXT, FS_SAVE_COVER_IMAGE, FS_READ_IMAGE_BASE64,
  SHELL_OPEN_EXTERNAL, SHELL_SHOW_ITEM_IN_FOLDER,
  APP_LIFECYCLE_PREVIEW, APP_LIFECYCLE_PURGE, APP_AUDIT_QUERY, APP_BACKUP_LIST, APP_RESTORE_BACKUP,
  COVER_GENERATE,
} from '../channel/system.channel';
import {
  validateNotifyPush,
  validateDialogOpenFile, validateDialogSaveFile,
  validateFsReadText, validateFsWriteText, validateFsSaveCoverImage, validateFsReadImageBase64,
  validateShellOpenExternal, validateShellShowItemInFolder,
  validateRestoreBackup, validateCoverGenerate,
} from '../validator/system.validator';
import { guard, safe } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { lifecyclePreview, purgeExpired } from '../../services/sqlite/lifecycle';
import { auditQuery } from '../../services/sqlite/audit';
import { listBackups } from '../../services/sqlite/backup';
import { restoreBackupFile } from '../../services/sqlite/restore';
import { generateCoverImage } from '../../services/cover-image';
import { getDb } from '../../services/sqlite/connection';

type GetMainWindow = () => BrowserWindow | null;

export function registerSystemHandler(getMainWindow: GetMainWindow): void {
  /* ---------- 系统级消息通知（工单提醒等） ---------- */
  /** 发系统原生通知；不支持环境（如无通知中心）返回 false */
  ipcMain.handle(NOTIFY_PUSH, withChannelLog(NOTIFY_PUSH, guard((_e, args) => {
    const options = validateNotifyPush(args);
    if (!Notification.isSupported()) return false;
    new Notification({ title: options.title ?? '智客 DTC', body: options.body ?? '' }).show();
    return true;
  })));

  /** 应用/运行时信息（版本、平台、Electron/Chrome/Node 版本、userData 路径），关于页与诊断用 */
  ipcMain.handle(APP_INFO, withChannelLog(APP_INFO, guard(() => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }))));

  /** 客户端健康探测（MCP zhike_health 同源）：运行时长 + 数据库可用性（指挥前置检查） */
  ipcMain.handle(APP_HEALTH, withChannelLog(APP_HEALTH, guard(() => {
    let dbOk = true;
    try {
      getDb();
    } catch {
      dbOk = false;
    }
    return { ok: true, dbOk, uptimeMs: Math.round(process.uptime() * 1000) };
  })));

  /** 数据库诊断（MCP zhike_db_info 同源）：ops.db 路径 + 数据表清单 */
  ipcMain.handle(APP_DB_INFO, withChannelLog(APP_DB_INFO, guard(() => {
    const dbPath = path.join(app.getPath('userData'), 'ops.db');
    const d = getDb();
    const tables = (d
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all() as { name: string }[]).map((r) => r.name);
    return {
      dbPath,
      exists: true,
      tables,
      hint: 'schema 详情见项目 skill references/schema.md',
    };
  })));

  /* ---------- 窗口控制（自定义标题栏的替代按钮；A-1 修复后引用随 closed 置空） ---------- */
  ipcMain.handle(WINDOW_MINIMIZE, withChannelLog(WINDOW_MINIMIZE, guard(() =>
    getMainWindow()?.minimize())));
  /** 最大化/还原切换（当前已最大化则还原） */
  ipcMain.handle(WINDOW_TOGGLE_MAXIMIZE, withChannelLog(WINDOW_TOGGLE_MAXIMIZE, guard(() => {
    const win = getMainWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  })));
  /** 关闭主窗（macOS 下应用驻留，触发 A-1 的 closed 置空） */
  ipcMain.handle(WINDOW_CLOSE, withChannelLog(WINDOW_CLOSE, guard(() =>
    getMainWindow()?.close())));
  /** 查询主窗是否处于最大化（自定义标题栏切换图标用） */
  ipcMain.handle(WINDOW_IS_MAXIMIZED, withChannelLog(WINDOW_IS_MAXIMIZED, guard(() =>
    getMainWindow()?.isMaximized() ?? false)));

  /* ---------- 原生对话框 ---------- */
  /** 打开文件选择框；取消返回 []，选中返回路径数组 */
  ipcMain.handle(DIALOG_OPEN_FILE, withChannelLog(DIALOG_OPEN_FILE, guard(async (_e, args) => {
    const options = validateDialogOpenFile(args);
    const win = BrowserWindow.getFocusedWindow() ?? getMainWindow();
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      title: options.title,
      filters: options.filters,
      properties: options.properties ?? ['openFile'],
    });
    return res.canceled ? [] : res.filePaths;
  })));
  /** 打开保存文件框；取消返回 null，确认返回目标路径 */
  ipcMain.handle(DIALOG_SAVE_FILE, withChannelLog(DIALOG_SAVE_FILE, guard(async (_e, args) => {
    const options = validateDialogSaveFile(args);
    const win = BrowserWindow.getFocusedWindow() ?? getMainWindow();
    if (!win) return null;
    const res = await dialog.showSaveDialog(win, {
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters,
    });
    return res.canceled ? null : res.filePath;
  })));

  /* ---------- 文件读写 ----------
     B-3（审查记录）：fs:* 接受渲染层任意路径 —— 已在《31-全量过审-审计台账》裁决为
     P3 注记风险接受（渲染层可信：contextIsolation + 无远端内容 + 本地单用户信任模型）。
     若未来引入外部网页内容加载，需重新评估并加目录前缀白名单。 */
  ipcMain.handle(FS_READ_TEXT, withChannelLog(FS_READ_TEXT, guard(async (_e, args) => {
    const { path } = validateFsReadText(args);
    return fsp.readFile(path, 'utf-8');
  })));
  ipcMain.handle(FS_WRITE_TEXT, withChannelLog(FS_WRITE_TEXT, guard(async (_e, args) => {
    const { path, content } = validateFsWriteText(args);
    return fsp.writeFile(path, content, 'utf-8');
  })));
  /** 保存裁剪后的封面图到 userData/cover 目录，返回本地路径 */
  ipcMain.handle(FS_SAVE_COVER_IMAGE, withChannelLog(FS_SAVE_COVER_IMAGE, guard(async (_e, args) => {
    const { base64 } = validateFsSaveCoverImage(args);
    const dir = path.join(app.getPath('userData'), 'cover');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `cover-${Date.now()}.jpg`);
    await fsp.writeFile(file, Buffer.from(base64, 'base64'));
    return file;
  })));
  /** 读取本地图片转 base64（渲染进程加载本地图片用，绕过 file:// 安全限制） */
  ipcMain.handle(FS_READ_IMAGE_BASE64, withChannelLog(FS_READ_IMAGE_BASE64, guard(async (_e, args) => {
    const { path } = validateFsReadImageBase64(args);
    const buf = await fsp.readFile(path);
    return buf.toString('base64');
  })));

  /* ---------- 外部链接 / 文件管理器 ---------- */
  /** 用系统默认浏览器打开外部链接；validator 已确保仅放行 http/https */
  ipcMain.handle(SHELL_OPEN_EXTERNAL, withChannelLog(SHELL_OPEN_EXTERNAL, guard(async (_e, args) => {
    const { url } = validateShellOpenExternal(args);
    await shell.openExternal(url);
  })));
  /** 在系统文件管理器中定位并选中文件 */
  ipcMain.handle(SHELL_SHOW_ITEM_IN_FOLDER, withChannelLog(SHELL_SHOW_ITEM_IN_FOLDER, guard((_e, args) => {
    const { path } = validateShellShowItemInFolder(args);
    return shell.showItemInFolder(path);
  })));

  /* ---------- 数据生命周期 / 审计 / 备份（T-07-003/005，ADR-0016/0019，全部 guard） ----------
     保留期决议：原始日志 180 天 / Digest 派生 90 天 / 浏览会话 30 天 / 审计 180 天。 */
  /** 预览到期数据清单（各类记录数 + 文件数），不执行删除；设置页展示用 */
  ipcMain.handle(APP_LIFECYCLE_PREVIEW, withChannelLog(APP_LIFECYCLE_PREVIEW, guard(() => lifecyclePreview())));
  /** 执行到期数据清理，返回删除统计与被删文件列表 */
  ipcMain.handle(APP_LIFECYCLE_PURGE, withChannelLog(APP_LIFECYCLE_PURGE, guard(() => purgeExpired())));
  /** 审计日志分页查询（q 为过滤条件，缺省查全部） */
  ipcMain.handle(APP_AUDIT_QUERY, withChannelLog(APP_AUDIT_QUERY, guard((_e, args) =>
    auditQuery(args?.query ?? {}))));
  /** 列出 userData/backups/ 下全部备份档（pre-migrate 档含标记） */
  ipcMain.handle(APP_BACKUP_LIST, withChannelLog(APP_BACKUP_LIST, guard(() => listBackups())));
  /** 从指定备份档恢复数据库（不可逆，先弹原生二次确认卡） */
  ipcMain.handle(APP_RESTORE_BACKUP, withChannelLog(APP_RESTORE_BACKUP, guard(async (_e, args) => {
    const { backupFile } = validateRestoreBackup(args);
    // 影响确认卡（ADR-0019 §3.3）：恢复动作不可逆性高，原生 dialog 二次确认。
    // B-2（审查记录）：主窗可能已销毁（macOS 关窗驻留），owner 取聚焦窗兜底主窗，
    // 两者皆无时用无窗参形式，避免 showMessageBoxSync(null) 抛 TypeError。
    const owner = BrowserWindow.getFocusedWindow() ?? getMainWindow();
    const confirmOptions: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['取消', '确认恢复'],
      defaultId: 0,
      cancelId: 0,
      title: '确认从备份恢复',
      message: `将从备份档恢复数据库：${backupFile.split(/[\\/]/).pop()}`,
      detail: '当前数据库将改名 .broken 留证（可用于回退）；\n' +
        '恢复以该备份档生成时刻为准，其后的新增数据不会找回；\n' +
        '恢复前请确保巡航与采集任务已停止。',
    };
    const choice = owner
      ? dialog.showMessageBoxSync(owner, confirmOptions)
      : dialog.showMessageBoxSync(confirmOptions);
    if (choice !== 1) return { cancelled: true };
    const result = await restoreBackupFile(backupFile);
    return { cancelled: false, ...result };
  })));

  /* ---------- 封面图（OP-30 文章投放配图：文生图 → 落盘 → 随投放载荷进编辑器） ---------- */
  /** 按标题+平台名生成封面配图并落盘，返回文件路径；结果型通道（safe 兜底 ok/message） */
  ipcMain.handle(COVER_GENERATE, withChannelLog(COVER_GENERATE, safe(COVER_GENERATE, (_e, args) => {
    const { title, platformLabel } = validateCoverGenerate(args);
    return generateCoverImage(title, platformLabel);
  })));
}
