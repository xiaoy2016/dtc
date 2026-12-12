/**
 * IPC Handler · 运行日志域（v2 全局日志）：log:*。
 * 原内嵌于 services/log/logger.ts（服务域自注册），8 层架构归位迁入 ipc/；
 * logger.ts 只保留日志服务本体，通道装配统一在 ipc/handler/（一域一文件）。
 */
import { ipcMain } from 'electron';
import { LOG_WRITE, LOG_READ, LOG_FILES, LOG_DIR } from '../channel/log.channel';
import { validateLogWrite, validateLogRead } from '../validator/log.validator';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { logEvent, readAllLogs, listLogFiles, logDir } from '../../services/log/logger';

/** ipcMain 句柄类型（测试注入假 ipcMain 捕获注册，与真 electron 句柄同形状） */
type IpcMainLike = { handle(channel: string, listener: (...args: any[]) => unknown): void };

export function registerLogHandler(target: IpcMainLike = ipcMain): void {
  /** 前端写日志（主进程单例 + SQLite 幂等 + traceId） */
  target.handle(LOG_WRITE, withChannelLog(LOG_WRITE, guard((_e, args) => {
    const { level, scope, step, data, opId, traceId, bizId } = validateLogWrite(args);
    return logEvent(level, scope, step, data, opId, traceId, bizId);
  })));
  /** 读取聚合日志（traceId / bizId 过滤） */
  target.handle(LOG_READ, withChannelLog(LOG_READ, guard((_e, args) =>
    readAllLogs(validateLogRead(args)))));
  /** 列出日志文件 */
  target.handle(LOG_FILES, withChannelLog(LOG_FILES, guard(() => listLogFiles())));
  /** 当前日志目录 */
  target.handle(LOG_DIR, withChannelLog(LOG_DIR, guard(() => logDir())));
}
