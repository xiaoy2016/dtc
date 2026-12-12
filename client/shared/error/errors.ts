/**
 * 统一异常机制 —— 全应用唯一错误码表 + AppError（审查批次 2026-12-11：异常抽离）。
 *
 * 分层约定：
 *   1. 服务层抛 AppError(code, message)，码从 ERR 取，禁止裸 Error 携带语义
 *   2. IPC safe 通道：异常 → { ok:false, code, message }（渲染层可编程判断）
 *   3. IPC guard 通道：异常 → Error('[CODE] message')（Electron invoke 的 rejection
 *      只保留 message，码经前缀传递；渲染层可 parse 前缀）
 *   4. 容错型模块（proxy-fallback 等无 IPC 面的降级路径）：保持返回值语义不变，
 *      只补带码日志，静默降级必须有迹可查
 */

/** 统一错误码：域前缀_原因，新增码必须进本表（禁止散落字符串） */
export const ERR = {
  /* 配置存储（services/config/store.ts） */
  STORE_CORRUPT: 'STORE_CORRUPT',             // store.json 存在但读取/解析失败（fail-loud，防覆盖丢失）
  STORE_WRITE_FAILED: 'STORE_WRITE_FAILED',   // 落盘失败（含退出前 flush）

  /* 敏感配置（services/config/secure-store.ts） */
  SECURE_UNAVAILABLE: 'SECURE_UNAVAILABLE',       // safeStorage 不可用（不落明文兜底）
  SECURE_DECRYPT_FAILED: 'SECURE_DECRYPT_FAILED', // 解密失败（Keychain/DSPAPI 变更等）
  SECURE_STORE_CORRUPT: 'SECURE_STORE_CORRUPT',   // secure.json 损坏（按未配置处理 + 告警）
  SECURE_WRITE_FAILED: 'SECURE_WRITE_FAILED',     // 加密写盘失败

  /* 封面生成（services/cover-image.ts） */
  COVER_AI_FAILED: 'COVER_AI_FAILED',           // AI 文生图失败（含 HTTP/下载/格式异常）
  COVER_INVALID_IMAGE: 'COVER_INVALID_IMAGE',   // 拿到的图片无法解码/尺寸无效
  COVER_FALLBACK_FAILED: 'COVER_FALLBACK_FAILED', // AI 失败且本地兜底也失败（彻底失败）

  /* 代理容错（services/network/proxy-fallback.ts，仅日志码） */
  PROXY_PROBE_FAILED: 'PROXY_PROBE_FAILED',     // 代理探测异常，保持跟随系统

  /* IPC 边界（ipc/validator/kit.ts + ipc/core/args.ts） */
  IPC_INVALID_ARG: 'IPC_INVALID_ARG',       // 通道参数缺失/类型非法（渲染层入参校验收口）
  IPC_SENDER_UNTRUSTED: 'IPC_SENDER_UNTRUSTED', // 调用来源不是应用窗口（guard/safe 统一拒绝）
  IPC_TIMEOUT: 'IPC_TIMEOUT',               // 通道调用超过时限（withTimeout，主进程侧工作不因此取消）

  /* 通用 */
  UNKNOWN: 'UNKNOWN',
} as const;

export type ErrCode = (typeof ERR)[keyof typeof ERR];

/** 服务层标准异常：code 必须出自 ERR 码表 */
export class AppError extends Error {
  constructor(
    public readonly code: ErrCode,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** unknown 收窄为 { code, message }：AppError 取码，其余取挂载的 code 属性，再退 UNKNOWN */
export function toErrPayload(e: unknown): { code: ErrCode; message: string } {
  if (e instanceof AppError) return { code: e.code, message: e.message };
  const mounted = (e as { code?: unknown } | null)?.code;
  if (typeof mounted === 'string') return { code: mounted as ErrCode, message: e instanceof Error ? e.message : String(e) };
  return { code: ERR.UNKNOWN, message: e instanceof Error ? e.message : String(e) };
}

/** guard 通道的码传递格式：'[CODE] message'（渲染层 parse 前缀判断类型） */
export function wrapMessage(code: ErrCode, message: string): string {
  return `[${code}] ${message}`;
}
