/**
 * MCP · JSON-RPC 协议层（client/mcp 双层拆分：api 工具面 / server 服务器）。
 *
 * 职责：定义 JSON-RPC 2.0 消息契约与 method 分发（initialize / ping / tools/list / tools/call），
 * 并装配调用链留痕（traceId/opId + logToolCall）。不感知 HTTP 传输细节（信封由 transport 层拆装），
 * 不感知业务实现（工具经 api 注册表的 Map 注入，run 落到 ipc/core/*）。
 */
import type { McpHttpDeps, McpTool } from '../api/tools/shared';
import { logToolCall, newTraceId, runWithTrace } from '../../services/log/logger';
import { stableOpId } from '../../shared/trace/trace-op';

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

export const PROTOCOL_VERSION = '2024-11-05';

export interface RpcRouterDeps {
  tools: Map<string, McpTool>;
  deps: McpHttpDeps;
  startedAt: number;
}

/**
 * method 分发器：POST /mcp 解析出的 JSON-RPC 消息经此路由。
 * 返回 null 表示通知（无需应答，transport 层回 204）。
 */
export function createRpcRouter({ tools, deps, startedAt }: RpcRouterDeps): (msg: JsonRpcRequest) => Promise<JsonRpcResponse | null> {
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
        const args = (params?.arguments as Record<string, unknown>) ?? {};
        // v2 调用链：入参可带 traceId（上游传入则沿用，串联多轮）；缺省新建。
        // opId = hash(traceId + 工具名 + 参数 canonical JSON)，重试/重放同键 → 日志去重。
        const traceId = (params?.traceId as string) || newTraceId();
        const opId = (params?.opId as string) || stableOpId(traceId, name, args);
        return runWithTrace(traceId, async () => {
          try {
            // Electron 自己调用全局日志：每次 MCP 工具调用前后自动留痕（不依赖测试手写）
            const out = await tool.run(args);
            logToolCall(name, args, out, undefined, opId, traceId);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
                traceId, opId,
              },
            };
          } catch (err) {
            // 业务错误以工具结果形式返回（isError），便于 Agent 阅读并自我纠正
            logToolCall(name, args, undefined, err, opId, traceId);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: `错误：${err instanceof Error ? err.message : String(err)}` }],
                isError: true, traceId, opId,
              },
            };
          }
        });
      }
      default:
        if (id !== undefined) return { jsonrpc: '2.0', id, error: { code: -32601, message: `未知方法：${method}` } };
        return null;
    }
  }
  return handleRpc;
}
