/**
 * 全局异常处理（12 模块架构 · 模块 4 异常处理）。
 *
 * 职责：兜住主进程三类未捕获异常——uncaughtException / unhandledRejection /
 * 渲染进程崩溃（render-process-gone 在 bootstrap/window.ts 内就近挂接）。
 *
 * 策略（桌面单机应用）：记录 ERROR 日志后保持进程存活——
 *   - 本地应用崩溃的代价（白屏丢上下文）高于带伤运行；
 *   - 数据层全部走事务（better-sqlite3），单次异常不会留下半写状态；
 *   - 日志经 v2 全局日志落盘（未初始化时 no-op，不阻塞启动序列）。
 */
import { logEvent } from '../services/log/logger';

/** 是否已注册（防重复注册叠加 handler） */
let registered = false;

/** 记录一条进程级异常：先走 v2 日志，再兜底 console（日志未初始化/自身异常时可见） */
function reportProcessError(kind: string, err: unknown): void {
  const message = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  console.error(`[process:${kind}]`, message);
  try {
    logEvent('ERROR', 'PROCESS', kind, { message: message.slice(0, 2000) });
  } catch (logErr) {
    console.error('[process:exception] 日志写入失败:', logErr);
  }
}

/** 注册全局异常兜底；在 main.ts 顶部（任何业务模块加载前）调用一次 */
export function registerGlobalErrorHandlers(): void {
  if (registered) return;
  registered = true;
  process.on('uncaughtException', (err) => reportProcessError('uncaughtException', err));
  process.on('unhandledRejection', (reason) => reportProcessError('unhandledRejection', reason));
}
