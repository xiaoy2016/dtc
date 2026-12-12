/**
 * 智客 MCP 桥 · 配置与环境（client/mcp/bridge/ 拆分：config/discover/launch/forward/bridge）。
 *
 * 本目录是宿主（WorkBuddy 等 stdio MCP 宿主）拉起的独立转发进程，不是客户端的一部分：
 * 保持裸 .mjs（零构建、零依赖、node 直跑），与 client/mcp/server/（客户端内嵌 MCP 服务）严格分离。
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 项目根（client/mcp/bridge/ 上三级），自动拉起客户端时作为 spawn cwd */
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');

/* 端口扫描段：与 client/mcp/server/http.ts 的 PORT_SCAN_* 保持一致 */
export const PORT_SCAN_START = 5177;
export const PORT_SCAN_END = 5186;

/** 自动拉起等待上限：dev 编排（tsc 编译 + vite + electron）冷启约 20~40s，留足余量 */
export const AUTOLAUNCH_WAIT_MS = 75_000;

/** 单次 RPC 请求超时 */
export const REQUEST_TIMEOUT_MS = 30_000;

/* 环境开关 */
export const NO_AUTOLAUNCH = process.env.ZHIKE_MCP_NO_AUTOLAUNCH === '1';
export const DIRECT_URL = process.env.ZHIKE_MCP_HTTP_URL || '';

/** 进程日志（stderr：stdout 是 MCP 协议通道，日志绝不能写进去） */
export function log(msg) {
  process.stderr.write(`[zhike-bridge] ${msg}\n`);
}
