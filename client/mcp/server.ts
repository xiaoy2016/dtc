/**
 * 智客 DTC · 客户端内嵌 MCP HTTP 服务（V11-T2）
 *
 * 「客户端启动 = MCP 启动」：Electron 主进程 whenReady 后启动本服务，
 * WorkBuddy 经 packages/mcp-server/bridge.mjs（stdio⇄HTTP）接入，即可指挥客户端全部能力。
 *
 * 协议：HTTP POST /mcp（JSON-RPC 2.0 单请求单响应；notification 返回 204）
 *       GET  /health → { ok, port, uptimeMs }
 * 端口：5177 起扫描至 5186，取首个可用；实际端口写入 userData/mcp-http.json。
 * 测试：createMcpHttpServer 为纯工厂（依赖注入），vitest 中以随机端口 + fixture 库运行。
 */
import * as http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTools, registerDomainTools, registerAnalyticsTools, registerExportTools, type McpHttpDeps, type McpTool } from './tools';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: {
    content?: { type: string; text: string }[];
    isError?: boolean;
    tools?: { name: string; description: string; inputSchema: unknown }[];
    serverInfo?: { name: string; title: string; version: string };
    capabilities?: { tools: Record<string, never> };
    protocolVersion?: string;
    [k: string]: unknown;
  };
  error?: { code: number; message: string };
}

const PORT_SCAN_START = 5177;
const PORT_SCAN_END = 5186;
export const PROTOCOL_VERSION = '2024-11-05';

export interface McpHttpServer {
  start(): Promise<number>;
  stop(): void;
  readonly port: number;
  /** ops.db 连接（调度器 onDailyReport 复用聚合口径；每次调用返回单例连接） */
  openDb(): DatabaseSync;
}

export function createMcpHttpServer(deps: McpHttpDeps): McpHttpServer {
  const { tools, startedAt, openDb } = createTools(deps);
  registerDomainTools(tools, deps);
  registerAnalyticsTools(tools, openDb); // v13.2：纯 SQL 只读分析域，无需注入依赖
  registerExportTools(tools, openDb, deps); // v13.3：CSV 导出域

  let boundPort = 0;
  let srv: http.Server | null = null;

  function reply(res: http.ServerResponse, id: JsonRpcRequest['id'], result: JsonRpcResponse['result']): void {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }
  function replyError(res: http.ServerResponse, id: JsonRpcRequest['id'] | null, code: number, message: string): void {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
  }

  async function handleRpc(msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const { id, method, params } = msg;
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: (params?.protocolVersion as string) || PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'zhike-dtc', title: '智客 DTC 线索域（客户端内嵌）', version: deps.appInfo?.version ?? '0.1.0' },
          },
        };
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null; // 通知无需应答
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: [...tools.values()].map((t: McpTool) => t.def) } };
      case 'tools/call': {
        const name = params?.name as string;
        const tool = tools.get(name);
        if (!tool) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: `未知工具：${name}` } };
        }
        try {
          const out = await tool.run((params?.arguments as Record<string, unknown>) ?? {});
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] },
          };
        } catch (err) {
          // 业务错误以工具结果形式返回（isError），便于 Agent 阅读并自我纠正
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `错误：${err instanceof Error ? err.message : String(err)}` }], isError: true },
          };
        }
      }
      default:
        if (id !== undefined) return { jsonrpc: '2.0', id, error: { code: -32601, message: `未知方法：${method}` } };
        return null;
    }
  }

  async function scanFreePort(start: number, end: number): Promise<number> {
    const net = await import('node:net');
    for (let p = start; p <= end; p++) {
      const free = await new Promise<boolean>((resolve) => {
        const tester = net.createServer();
        tester.once('error', () => resolve(false));
        tester.once('listening', () => tester.close(() => resolve(true)));
        tester.listen(p, '127.0.0.1');
      });
      if (free) return p;
    }
    throw new Error(`${start}~${end} 端口均被占用，无法启动内嵌 MCP 服务`);
  }

  function writePortFile(port: number): void {
    // userData 由调用方经 deps.appInfo 无法携带，端口文件路径由环境变量注入；
    // 测试（随机端口）不写文件。
    const dir = process.env.ZHIKE_USER_DATA_DIR;
    if (!dir) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'mcp-http.json'),
        JSON.stringify({ port, pid: process.pid, startedAt: new Date(startedAt).toISOString() }, null, 2),
      );
    } catch {
      /* 端口文件失败不阻断服务 */
    }
  }

  function removePortFile(): void {
    const dir = process.env.ZHIKE_USER_DATA_DIR;
    if (!dir) return;
    try { fs.rmSync(path.join(dir, 'mcp-http.json'), { force: true }); } catch { /* 忽略 */ }
  }

  return {
    get port() { return boundPort; },
    async start(): Promise<number> {
      // 客户端真实场景（域依赖已注入）：扫 5177~5186 固定段；测试场景：随机端口
      const preferScan = Boolean(deps.rpa);
      const listenPort = preferScan ? await scanFreePort(PORT_SCAN_START, PORT_SCAN_END) : 0;
      boundPort = await new Promise<number>((resolve, reject) => {
        srv = http.createServer((req, res) => {
          if (req.method === 'GET' && req.url === '/health') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, port: boundPort, uptimeMs: Date.now() - startedAt }));
            return;
          }
          if (req.method !== 'POST' || req.url !== '/mcp') {
            res.writeHead(404).end();
            return;
          }
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', async () => {
            let msg: JsonRpcRequest;
            try {
              msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch {
              replyError(res, null, -32700, 'JSON 解析失败');
              return;
            }
            const out = await handleRpc(msg);
            if (out === null) {
              res.writeHead(204).end(); // 通知无需应答
              return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(out));
          });
        });
        srv.once('error', reject);
        srv.listen(listenPort, '127.0.0.1', () => {
          resolve((srv!.address() as { port: number }).port);
        });
      });
      writePortFile(boundPort);
      return boundPort;
    },
    stop(): void {
      srv?.close();
      srv = null;
      removePortFile();
    },
    openDb,
  };
}

/** 客户端启动入口：组装真实依赖（electron app / facade / scheduler / collect）并启动服务 */
export async function startClientMcpHttp(ctx: {
  dbPath: string;
  userDataDir: string;
  exportDir?: string;
  appInfo: McpHttpDeps['appInfo'];
  rpa: McpHttpDeps['rpa'];
  scheduler?: McpHttpDeps['scheduler'];
  collect?: McpHttpDeps['collect'];
  workflow?: McpHttpDeps['workflow'];
}): Promise<McpHttpServer> {
  process.env.ZHIKE_USER_DATA_DIR = ctx.userDataDir;
  const server = createMcpHttpServer({
    dbPath: ctx.dbPath,
    exportDir: ctx.exportDir,
    appInfo: ctx.appInfo,
    rpa: ctx.rpa,
    scheduler: ctx.scheduler,
    collect: ctx.collect,
    workflow: ctx.workflow,
  });
  await server.start();
  return server;
}
