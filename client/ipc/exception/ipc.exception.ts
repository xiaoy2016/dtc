/**
 * IPC · 异常收口层 —— 数据型/结果型通道统一包装（原 ipc/helpers.ts，8 层架构归位）。
 *
 * 两个包装器的契约区别（选错会破坏渲染层数据流，见 docs/v3/client/main.ts-审查记录.md B-1）：
 *   - safe  → 结果型通道：返回体本身带 ok/message，异常兜底为 { ok:false, code, message }
 *   - guard → 数据型通道：返回数组/实体，异常必须抛给渲染层 catch；
 *             若兜底成 { ok:false }，渲染层会把错误对象当实体塞进 store，
 *             后续 accounts.filter(...) 直接崩溃（契约被破坏）。
 *
 * 统一错误码（shared/errors.ts）：safe 返回体带 code 字段；guard 抛出
 * Error('[CODE] message')——Electron invoke 的 rejection 只保留 message，码经前缀传递。
 *
 * 边界纪律（IPC 接口规范 2026-12-12 补齐）：
 *   - 来源校验：所有通道入口校验 sender 来自应用窗口（BrowserWindow.fromWebContents），
 *     非法来源抛 AppError(IPC_SENDER_UNTRUSTED)，走各自的 catch 统一转码（规范 §6.4）；
 *   - 失败留痕：guard 失败由 logger/ 层（withChannelLog catch）带通道名记 ERROR；
 *     safe 失败在自身 catch 记 ERROR（safe 签名带通道名）。日志经 logEvent 遵守
 *     v2 C1 开关（打包环境 no-op），console.error 保留开发态可见性（规范 §8）；
 *   - 超时：withTimeout(ms) 供长耗时通道（调度 runNow / 采集 extOpen/extSnapshot /
 *     导出 CSV / 日报）显式包装；超时只提前对渲染层返回失败，主进程侧工作不因此取消。
 */
import { BrowserWindow } from 'electron';
import { AppError, ERR, toErrPayload, wrapMessage, type ErrCode } from '../../shared/error/errors';
import { logEvent } from '../../services/log/logger';

/** 日志脱敏：平台错误里可能带 URL 与 query，避免 secret / token 落进主进程日志 */
export const redact = (text: string): string =>
  text.replace(/([^&=?\s]*(?:secret|token|key|password|pwd)[^&=\s]*=)([^&\s]+)/gi, '$1***');

/** 来源校验：invoke/handle 首参为 IpcMainInvokeEvent，sender 必须属于本应用窗口（规范 §6.4） */
const trustedSender = (e: unknown): boolean => {
  try {
    const sender = (e as { sender?: Electron.WebContents } | undefined)?.sender;
    return !!sender && !sender.isDestroyed() && !!BrowserWindow.fromWebContents(sender);
  } catch {
    return false; // senderFrame 已销毁等边界，按不可信处理
  }
};

/** 通道入口统一校验：不合法直接抛码，由 guard/safe 各自的 catch 转码/兜底 */
const assertTrusted = (e: unknown): void => {
  if (!trustedSender(e)) throw new AppError(ERR.IPC_SENDER_UNTRUSTED, 'IPC 调用来源非法（非应用窗口）');
};

/** 结果型通道包装：异常记日志（带码）后兜底为 { ok:false, code, message }，渲染层无需 try/catch。
 *  channel：通道名，失败留痕用（guard 通道的失败留痕在 withChannelLog，故签名不对称）。 */
export const safe = (channel: string, fn: (...args: any[]) => any) => async (...args: any[]) => {
  assertTrusted(args[0]);
  try { return await fn(...args); }
  catch (e) {
    const { code, message } = toErrPayload(e);
    console.error('[IPC channel]', channel, code, redact(message));
    logEvent('ERROR', 'IPC', channel, { code, message: redact(message) });
    return { ok: false, code, message: redact(message) };
  }
};

/** 数据型通道包装：异常记日志（带码）后统一抛 Error('[CODE] message')，渲染层 catch。
 *  码同时挂载到 error.code（toErrPayload 可读回），供外层 withChannelLog 失败留痕带码——
 *  Electron invoke 的 rejection 只保留 message，码经前缀传递不受影响。
 *  失败留痕（带通道名/耗时）由外层 withChannelLog 的 catch 负责，这里只抛不记，避免双写。 */
export const guard = (fn: (...args: any[]) => any) => async (...args: any[]) => {
  assertTrusted(args[0]);
  try { return await fn(...args); }
  catch (e) {
    const { code, message } = toErrPayload(e);
    const wrapped = new Error(wrapMessage(code, redact(message)));
    (wrapped as Error & { code: ErrCode }).code = code;
    throw wrapped;
  }
};

/**
 * 长耗时通道超时包装（规范 §7 超时项）：超过 ms 未返回则对渲染层抛 IPC_TIMEOUT。
 * 注意：主进程侧的底层工作（采集/调度/写盘）不因超时取消，仍会继续完成；
 * 因此仅用于「可接受迟到完成」的通道，交互型通道（如恢复备份的原生确认框）禁用。
 */
export const withTimeout = (ms: number, fn: (...args: any[]) => any) => async (...args: any[]) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(...args),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AppError(ERR.IPC_TIMEOUT, `IPC 调用超时（超过 ${ms}ms）`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
