/**
 * 智客 MCP 桥 · RPC 转发（client/mcp/bridge/ 拆分模块）。
 *
 * 职责：单条 JSON-RPC 消息 → POST /mcp → 解析响应。消息原样透传（协议都是 JSON-RPC，
 * 只是载体从 stdio 行换成 HTTP body）。HTTP 层错误以 {error} 返回，由入口层决定自愈/回写。
 */
import http from 'node:http';
import { REQUEST_TIMEOUT_MS } from './config.mjs';

export function postRpc(mcpUrl, msg, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const body = JSON.stringify(msg);
    const req = http.request(
      `${mcpUrl}/mcp`,
      { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode === 204) return resolve({ notification: true });
          try {
            resolve({ body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
          } catch (err) {
            resolve({ error: `响应解析失败：${err?.message}` });
          }
        });
      },
    );
    req.on('timeout', () => { req.destroy(); resolve({ error: `请求超时（>${timeoutMs}ms）` }); });
    req.on('error', (err) => resolve({ error: err?.message ?? String(err) }));
    req.write(body);
    req.end();
  });
}

/** isError 工具结果形态的错误回写（渲染层/宿主按 MCP 工具结果阅读，不破坏协议） */
export function replyErrorResult(id, message) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } };
}
