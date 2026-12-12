/**
 * MCP 测试 fixture：与 server/index.ts 相同组装链，但强制随机端口。
 *
 * 不能直接用 createMcpHttpServer：它按「注入 scheduler 即客户端真实场景」的约定
 * 走 5177~5186 固定段扫描——多个测试文件并行时在端口扫描上存在竞态（TOCTOU，
 * EADDRINUSE），且会与真实客户端实例抢 5177。测试一律随机端口、不写端口文件。
 */
import { createTools, registerDomainTools, registerAnalyticsTools, registerExportTools, type McpHttpDeps } from '../../../client/mcp/api';
import { createRpcRouter } from '../../../client/mcp/server/jsonrpc';
import { createHttpTransport, type McpHttpServer } from '../../../client/mcp/server/http';

export function createTestMcpServer(deps: McpHttpDeps): McpHttpServer {
  const { tools, startedAt, openDb } = createTools(deps);
  registerDomainTools(tools, deps); // scheduler/collect 桩注入 → 调度/采集/飞轮域注册（48 工具齐）
  registerAnalyticsTools(tools, openDb);
  registerExportTools(tools, openDb, deps);
  const router = createRpcRouter({ tools, deps, startedAt });
  const transport = createHttpTransport({ dbPath: deps.dbPath, router, preferScan: false }); // 随机端口
  return {
    get port() { return transport.port; },
    start: () => transport.start(),
    stop: () => transport.stop(),
    openDb: () => openDb(),
  };
}

/** 域依赖桩：记录调用（冒烟只打真实可达的域，桩方法返回 undefined 触发的业务错误可读） */
export const stubDeps = (dbPath: string): McpHttpDeps => {
  const noop = () => undefined;
  return {
    dbPath,
    appInfo: { version: '0.0.0-test', platform: 'darwin' },
    scheduler: { list: noop, set: noop, toggle: noop, run_now: noop },
    collect: { status: noop, tabs: noop, open: noop, close: noop, snapshot: noop, task_run: noop },
    exportDir: '',
  };
};
