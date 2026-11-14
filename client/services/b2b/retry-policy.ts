/**
 * 巡航错误分类器与重试退避（T-F4-004，ADR-0013）。
 *
 * 三档分类（设计 §4）：
 *   retryable —— 网络超时 / 临时服务错误（5xx、ECONNRESET/REFUSED）：指数退避重试，最多 MAX_RETRY_ATTEMPTS 次
 *   fatal     —— 权限拒绝 / 参数非法 / 站点明确阻断（风控页/验证码）：不重试，走跳站/冷却红线
 *   skip      —— 空页 / 死词 / 回环：引擎语义路径自行判定，不进重试循环
 *
 * 人工介入阈值（同属 ADR-0013）：
 *   同站 fatal 风控 ≥2 → 冷却跳站（沿用既有 probePage/reportWallHit 路径）
 *   AI 调用连续 5 次失败 → 降级 local 模式 + 播报
 *   连续 3 站导航失败 → 暂停 + 建议人工检查浏览器列
 */

export type CruiseErrorClass = 'retryable' | 'fatal' | 'skip';

/** 网络超时 + 临时服务错误（5xx / ECONNRESET / ECONNREFUSED / 502 / 503 / 504） */
const RETRYABLE_RE =
  /(timeout|timed[ _-]?out|etimedout|econnreset|econnrefused|ehostunreach|enetunreach|eai_again|\b5\d{2}\b|\b(502|503|504)\b|网络异常|服务器错误)/i;

/** 权限拒绝 / 参数非法 / 站点明确阻断（风控页文案 + 验证 URL 特征 + 403/blocked） */
const FATAL_RE =
  /(permission denied|权限不足|无效参数|invalid argument|typeerror|not a function|安全验证|拖动滑块|访问过于频繁|验证码|异常流量|captcha|security-check|wappass|\b403\b|forbidden|blocked)/i;

/** 引擎语义跳过（空页/死词/回环——不重试，调用方按语义换页/换站） */
const SKIP_RE = /(no-results|empty-page|dead-keyword|回环|loop-detected)/i;

/**
 * 错误三档分类。未知错误默认 retryable（宁可多试一次，也不放弃可能只是抖动的页面）。
 */
export function classifyCruiseError(err: unknown): CruiseErrorClass {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (!msg) return 'retryable';
  if (FATAL_RE.test(msg)) return 'fatal';
  if (SKIP_RE.test(msg)) return 'skip';
  if (RETRYABLE_RE.test(msg)) return 'retryable';
  return 'retryable';
}

/** 重试上限：3 次仍败 → 该页 failed，走跳站（attempts 已随每次失败记入检查点） */
export const MAX_RETRY_ATTEMPTS = 3;

/** 指数退避：1s → 2s → 4s，封顶 4s（attempt 从 1 计） */
export function backoffMs(attempt: number): number {
  if (attempt < 1) return 0;
  return Math.min(1000 * 2 ** (attempt - 1), 4000);
}
