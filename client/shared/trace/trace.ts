/**
 * 全局调用链 traceId 生成器（纯函数，无运行时依赖，主进程/渲染层/MCP/测试共用）。
 *
 * 一次用户旅程 / 一次 MCP 请求进入时生成一个 traceId，整条调用链共享：
 *  - Electron 内部经 logger 的 AsyncLocalStorage 自动传递；
 *  - 前端经 bridge.log.write(..., traceId) 显式传入；
 *  - MCP 经 JSON-RPC params.traceId 传入，server 回传 result.traceId。
 *
 * 格式：tr-<时间戳36进制>-<6位随机>，短、可读、跨进程唯一。
 */
export function newTraceId(): string {
  return `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
