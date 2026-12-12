#!/usr/bin/env node
/**
 * zhike-leads · 经 bridge 调用任一 MCP 工具的命令行助手（v17.8 飞轮实测用）
 *
 * 用法：
 *   node mcp-call.mjs <toolName> [jsonArgs]
 *   echo '{"platform":"YouTube","sourceUrl":"https://..."}' | node mcp-call.mjs zhike_snapshot_save
 *
 * 输出：工具返回的 JSON（原样）；失败时 stderr 打印错误并以 exit 1 结束。
 * 链路：本脚本 → stdio → bridge.mjs → 客户端内嵌 MCP HTTP（5177）→ ops.db。
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BRIDGE = process.env.ZHIKE_BRIDGE
  || '/Users/ttsaite/Desktop/小Y智客/client/mcp/bridge/bridge.mjs';
const [name, inlineArgs] = process.argv.slice(2);
if (!name) {
  process.stderr.write('用法：node mcp-call.mjs <toolName> [jsonArgs]\n');
  process.exit(2);
}
let args = {};
try {
  const raw = inlineArgs ?? readFileSync(0, 'utf8');
  args = raw && raw.trim() ? JSON.parse(raw) : {};
} catch (err) {
  process.stderr.write(`参数 JSON 解析失败：${err.message}\n`);
  process.exit(2);
}

const proc = spawn('node', [BRIDGE], { env: { ...process.env, ZHIKE_MCP_NO_AUTOLAUNCH: '0' } });
let buf = '';
let id = 0;
const pending = new Map();
proc.stdout.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      const resolve = pending.get(msg.id);
      if (resolve) { pending.delete(msg.id); resolve(msg); }
    } catch { /* 忽略坏行 */ }
  }
});
proc.stderr.on('data', (d) => process.stderr.write(d));

const request = (method, params) => new Promise((resolve, reject) => {
  const n = ++id;
  const timer = setTimeout(() => { pending.delete(n); reject(new Error(`超时：${method}`)); }, 30000);
  pending.set(n, (msg) => { clearTimeout(timer); resolve(msg); });
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
});

try {
  await request('initialize', { protocolVersion: '2024-11-05' });
  const res = await request('tools/call', { name, arguments: args });
  if (res.error) throw new Error(JSON.stringify(res.error));
  const text = res.result?.content?.[0]?.text ?? '';
  if (res.result?.isError) {
    process.stderr.write(`${text}\n`);
    process.exit(1);
  }
  process.stdout.write(`${text}\n`);
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
} finally {
  proc.kill();
}
