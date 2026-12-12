/**
 * MCP · 服务器组装入口（client/mcp 双层拆分：api 工具面 / server 服务器）。
 *
 * 组装顺序（正常 HTTP 服务器架构，自下而上）：
 *   api/          工具接口面（48 个 zhike_* 工具定义，run 落 ipc/core/*）
 *   → jsonrpc.ts  JSON-RPC 协议层（method 分发 + traceId/opId 留痕）
 *   → http.ts     HTTP 传输层（/health + /mcp 路由、端口扫描、端口文件）
 *   → index.ts    本文件：组装 + 对外句柄 McpHttpServer
 *
 * Electron 生命周期装配（startClientMcp/stopClientMcp）在 runtime.ts，
 * main.ts 只 import runtime，不感知 api/ 与协议细节。
 */
import { createTools, registerDomainTools, registerAnalyticsTools, registerExportTools, type McpHttpDeps } from '../api';
import { createRpcRouter } from './jsonrpc';
import { createHttpTransport, type McpHttpServer } from './http';

export type { McpHttpServer } from './http';

export function createMcpHttpServer(deps: McpHttpDeps): McpHttpServer {
  /* 工具面：基础域 + 依赖注入域（调度/采集）+ 纯只读分析域 + 导出域 */
  const { tools, startedAt, openDb } = createTools(deps);
  registerDomainTools(tools, deps);
  registerAnalyticsTools(tools, openDb); // v13.2：纯 SQL 只读分析域，无需注入依赖
  registerExportTools(tools, openDb, deps); // v13.3：CSV 导出域

  /* 协议层：JSON-RPC method 分发（traceId/opId 在 tools/call 内装配） */
  const router = createRpcRouter({ tools, deps, startedAt });

  /* 传输层：preferScan 与原契约一致——注入了 scheduler 即客户端真实场景（扫固定段），
     测试 fixture（无 scheduler）随机端口不写端口文件 */
  const transport = createHttpTransport({ dbPath: deps.dbPath, router, preferScan: Boolean(deps.scheduler) });

  return {
    get port() { return transport.port; },
    start: () => transport.start(),
    stop: () => transport.stop(),
    openDb: () => openDb(),
  };
}

/** 客户端启动入口：组装真实依赖（electron app / scheduler / collect）并启动服务 */
export async function startClientMcpHttp(ctx: {
  dbPath: string;
  userDataDir: string;
  exportDir?: string;
  appInfo: McpHttpDeps['appInfo'];
  scheduler?: McpHttpDeps['scheduler'];
  collect?: McpHttpDeps['collect'];
}): Promise<McpHttpServer> {
  process.env.ZHIKE_USER_DATA_DIR = ctx.userDataDir;
  const server = createMcpHttpServer({
    dbPath: ctx.dbPath,
    exportDir: ctx.exportDir,
    appInfo: ctx.appInfo,
    scheduler: ctx.scheduler,
    collect: ctx.collect,
  });
  await server.start();
  return server;
}
