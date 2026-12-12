/**
 * IPC 通道常量 · 运行日志域（v2 全局日志）：log:*。
 * 原内嵌于 services/log/logger.ts（服务域自注册），8 层架构归位迁入 ipc/。
 * 单一来源：preload.ts 与 handler/log.handler.ts 均引用本文件，禁止散落字符串。
 */
export const LOG_WRITE = 'log:write';
export const LOG_READ = 'log:read';
export const LOG_FILES = 'log:files';
export const LOG_DIR = 'log:dir';
