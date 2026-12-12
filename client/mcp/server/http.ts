/**
 * MCP · HTTP 传输层（client/mcp 双层拆分：api 工具面 / server 服务器）。
 *
 * 职责：监听 127.0.0.1、路由 GET /health 与 POST /mcp、端口扫描（5177~5186）与
 * 端口文件（userData/mcp-http.json）生命周期。只做信封拆装：收到的 JSON 字符串
 * 解析为 JSON-RPC 消息交给协议层（router），应答序列化写回。不感知工具与业务。
 */
import * as http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { JsonRpcRequest, JsonRpcResponse } from './jsonrpc';
import type { SqliteConn } from '../api/tools/shared';

export interface HttpTransportDeps {
  /** health 暴露 dbPath：供 bridge 探测时校验「连到的是同一个库」（v18.1 T5） */
  dbPath: string;
  /** JSON-RPC method 分发器（jsonrpc.ts 提供） */
  router: (msg: JsonRpcRequest) => Promise<JsonRpcResponse | null>;
  /** true=扫描 5177~5186 固定段（客户端真实场景）；false=随机端口（测试 fixture） */
  preferScan: boolean;
}

/** 传输层句柄：不含 openDb（业务连接由 index.ts 组装层附加） */
export interface HttpTransport {
  start(): Promise<number>;
  stop(): void;
  readonly port: number;
}

/** 对外完整句柄：传输层 + openDb（调度器 onDailyReport 复用聚合口径） */
export interface McpHttpServer extends HttpTransport {
  openDb(): SqliteConn;
}

const PORT_SCAN_START = 5177;
const PORT_SCAN_END = 5186;

export function createHttpTransport({ dbPath, router, preferScan }: HttpTransportDeps): HttpTransport {
  let boundPort = 0;
  let srv: http.Server | null = null;
  const startedAt = Date.now();

  function replyError(res: http.ServerResponse, id: JsonRpcRequest['id'] | null, code: number, message: string): void {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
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
    // userData 由调用方经环境变量注入；测试（随机端口）不写文件。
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
      const listenPort = preferScan ? await scanFreePort(PORT_SCAN_START, PORT_SCAN_END) : 0;
      boundPort = await new Promise<number>((resolve, reject) => {
        srv = http.createServer((req, res) => {
          if (req.method === 'GET' && req.url === '/health') {
            // v18.1 T5：暴露 dbPath/userDataDir，供 bridge 探测时校验「连到的是同一个库」，
            // 避免端口扫描误连到残留的、指向不同数据目录的客户端实例。
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({
              ok: true, port: boundPort, uptimeMs: Date.now() - startedAt,
              dbPath,
              userDataDir: process.env.ZHIKE_USER_DATA_DIR || '',
            }));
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
            const out = await router(msg);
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
  };
}
