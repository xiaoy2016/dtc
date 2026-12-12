/**
 * IPC 通道常量 · 系统域：通知 / 应用信息 / 窗口 / 对话框 / 文件 / 外链 /
 * 数据生命周期 / 审计 / 备份 / 封面图。
 * 单一来源：preload.ts 与 handler/system.handler.ts 均引用本文件，禁止散落字符串。
 */
/* 通知 */
export const NOTIFY_PUSH = 'notify:push';
/* 应用信息 */
export const APP_INFO = 'app:info';
/* 健康探测 / 数据库诊断（MCP zhike_health / zhike_db_info 同源） */
export const APP_HEALTH = 'app:health';
export const APP_DB_INFO = 'app:dbInfo';
/* 窗口控制 */
export const WINDOW_MINIMIZE = 'window:minimize';
export const WINDOW_TOGGLE_MAXIMIZE = 'window:toggleMaximize';
export const WINDOW_CLOSE = 'window:close';
export const WINDOW_IS_MAXIMIZED = 'window:isMaximized';
/* 原生对话框 */
export const DIALOG_OPEN_FILE = 'dialog:openFile';
export const DIALOG_SAVE_FILE = 'dialog:saveFile';
/* 文件读写 */
export const FS_READ_TEXT = 'fs:readText';
export const FS_WRITE_TEXT = 'fs:writeText';
export const FS_SAVE_COVER_IMAGE = 'fs:saveCoverImage';
export const FS_READ_IMAGE_BASE64 = 'fs:readImageBase64';
/* 外部链接 / 文件管理器 */
export const SHELL_OPEN_EXTERNAL = 'shell:openExternal';
export const SHELL_SHOW_ITEM_IN_FOLDER = 'shell:showItemInFolder';
/* 数据生命周期 / 审计 / 备份 */
export const APP_LIFECYCLE_PREVIEW = 'app:lifecyclePreview';
export const APP_LIFECYCLE_PURGE = 'app:lifecyclePurge';
export const APP_AUDIT_QUERY = 'app:auditQuery';
export const APP_BACKUP_LIST = 'app:backupList';
export const APP_RESTORE_BACKUP = 'app:restoreBackup';
/* 封面图 */
export const COVER_GENERATE = 'cover:generate';
