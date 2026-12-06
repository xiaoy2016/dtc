/**
 * 智客 DTC · stdio⇄HTTP 桥接器（V11-T2）
 *
 * WorkBuddy（mcp.json，command 模式）→ 本桥 → 客户端内嵌 MCP HTTP（127.0.0.1:5177~5186）。
 *
 * 行为：
 * 1. env ZHIKE_MCP_HTTP_URL 直连模式（测试/高级用途），否则扫描 5177~5186 GET /health；
 * 2. 全部不可达且未禁用自动拉起 → 自动拉起客户端（env -u ELECTRON_RUN_AS_NODE，
 *    --no-sandbox --disable-gpu，生产模式 electron .），轮询 /health ≤ 30s；
 * 3. stdin 每行 JSON-RPC → POST /mcp 透传 → stdout 回写；notification（204）不回写；
 * 4. 自愈：请求失败（ECONNREFUSED 等）→ 重新探测/拉起一次 → 重试一次 → 仍失败则
 *    以 isError 工具结果回写（含可读指引），不静默、不退出。
 *
 * 运行：node packages/mcp-server/bridge.mjs
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const PORT_SCAN_START = 5177;
const PORT_SCAN_END = 5186;
const AUTOLAUNCH_WAIT_MS = 30_000;
const NO_AUTOLAUNCH = process.env.ZHIKE_MCP_NO_AUTOLAUNCH === '1';
const DIRECT_URL = process.env.ZHIKE_MCP_HTTP_URL || '';

let mcpUrl = DIRECT_URL;
let clientProc = null;

function log(msg) {
  process.stderr.write(`[zhike-bridge] ${msg}\n`);
}

function healthCheck(url, timeoutMs = 300) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function discoverUrl() {
  if (DIRECT_URL) return (await healthCheck(DIRECT_URL)) ? DIRECT_URL : null;
  for (let p = PORT_SCAN_START; p <= PORT_SCAN_END; p++) {
    const url = `http://127.0.0.1:${p}`;
    if (await healthCheck(url)) return url;
  }
  return null;
}

/** 自动拉起客户端（生产 electron 主进程）。已验证的环境坑：
 *  会话环境 ELECTRON_RUN_AS_NODE=1 必须去掉；沙箱需 --no-sandbox --disable-gpu。 */
function launchClient() {
  if (clientProc || NO_AUTOLAUNCH) return;
  const electronBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'electron');
  if (!fs.existsSync(electronBin)) {
    log(`未找到 electron 可执行文件：${electronBin}（请在项目内运行）`);
    return;
  }
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.ELECTRON_RUN_AS_NODE;
  log('客户端未运行，自动拉起智客 DTC…');
  clientProc = spawn(electronBin, ['.', '--no-sandbox', '--disable-gpu'], {
    cwd: PROJECT_ROOT,
    env,
    detached: true,
    stdio: 'ignore',
  });
  clientProc.on('exit', () => { clientProc = null; });
  clientProc.unref();
}

async function ensureUrl() {
  const found = await discoverUrl();
  if (found) { mcpUrl = found; return found; }
  if (DIRECT_URL || NO_AUTOLAUNCH) return null;
  launchClient();
  const deadline = Date.now() + AUTOLAUNCH_WAIT_MS;
  while (Date.now() < deadline) {
    const found2 = await discoverUrl();
    if (found2) { mcpUrl = found2; return found2; }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

function postRpc(msg, timeoutMs = 30_000) {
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

function replyErrorResult(id, message) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } };
}

let buffer = '';
let ready = false;
let pending = 0;
let stdinEnded = false;

function maybeExit() {
  if (stdinEnded && pending === 0) process.exit(0);
}

async function onLine(line) {
  pending++;
  try {
    let msg;
    try { msg = JSON.parse(line); } catch (err) { log(`坏行忽略：${err?.message}`); return; }
    const { id, method, params } = msg;

    if (id === undefined) return; // 通知转发无意义（HTTP 无粘性会话），静默

    // 所有带 id 的请求统一过 ensureUrl 闸（多行并发时保证先发现/拉起客户端）
    if (!ready) {
      const found = await ensureUrl();
      if (!found) {
        process.stdout.write(JSON.stringify(replyErrorResult(
          id,
          '错误：智客 DTC 客户端未运行且自动拉起失败。请先启动客户端（或设置 ZHIKE_MCP_HTTP_URL 指向已运行的实例）后重试。',
        )) + '\n');
        return;
      }
      ready = true;
      log(`已连接客户端内嵌 MCP：${mcpUrl}`);
    }

    let out = await postRpc(msg);
    if (out.error) {
      // 自愈：重探测/拉起一次后重试一次
      ready = false;
      const found = await ensureUrl();
      if (found) {
        ready = true;
        out = await postRpc(msg);
      }
      if (out.error) {
        process.stdout.write(JSON.stringify(replyErrorResult(
          id,
          `错误：智客 DTC 客户端 MCP 不可达（${out.error}）。请启动客户端后重试。`,
        )) + '\n');
        return;
      }
    }
    if (out.notification) return;
    process.stdout.write(JSON.stringify(out.body) + '\n');
  } finally {
    pending--;
    maybeExit();
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line) void onLine(line);
  }
});
process.stdin.on('end', () => {
  stdinEnded = true;
  maybeExit();
});

log('桥接器就绪（stdio⇄HTTP，探测 127.0.0.1:5177~5186）');
