/**
 * IPC · 日志留痕层 —— 通道调用统一计时与写盘（8 层架构 logger/）。
 *
 * 职责（IPC 接口规范 2026-12-12 补齐，规范 §8）：
 *   - 成功路径：记录耗时（scope=IPC，step=通道名），超 SLOW_CHANNEL_MS 记 WARN，
 *     便于发现主进程阻塞型通道；
 *   - 失败路径：guard 通道异常原样上抛前记 ERROR（带通道名/错误码/耗时）——
 *     safe 结果型通道的失败留痕在 exception/ 层（safe 自带通道名签名），
 *     其 ok:false 兜底返回在这里跳过 INFO 记录，避免双写；
 *   - 日志经 logEvent 遵守 v2 C1 开关（打包环境 no-op，一行不写）。
 */
import { logEvent } from '../../services/log/logger';
import { toErrPayload } from '../../shared/error/errors';
import { redact } from '../exception/ipc.exception';

/** 慢通道阈值（ms）：超过记 WARN，便于发现主进程阻塞型通道 */
const SLOW_CHANNEL_MS = 200;

/** safe 结果型通道的失败兜底返回体：{ ok:false, ... }（跳过成功留痕，失败已由 safe 记） */
const isErrBody = (result: unknown): boolean =>
  !!result && typeof result === 'object' && (result as { ok?: unknown }).ok === false;

/** 通道处理器包装：计时 + 成功留痕 + 失败留痕（异常原样上抛，转码由 exception 层负责） */
export function withChannelLog<T extends (...args: any[]) => any>(
  channel: string,
  fn: T,
): T {
  return (async (...args: any[]) => {
    const start = Date.now();
    try {
      const result = await fn(...args);
      const ms = Date.now() - start;
      if (!isErrBody(result)) {
        logEvent(ms >= SLOW_CHANNEL_MS ? 'WARN' : 'INFO', 'IPC', channel, { ms });
      }
      return result;
    } catch (e) {
      const { code, message } = toErrPayload(e);
      logEvent('ERROR', 'IPC', channel, { code, ms: Date.now() - start, message: redact(message) });
      throw e;
    }
  }) as T;
}
