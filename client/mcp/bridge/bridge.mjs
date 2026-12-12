/**
 * 智客 DTC · stdio⇄HTTP 桥 —— 入口（client/mcp/bridge/ 拆分模块）。
 *
 * 桥的定位：宿主（WorkBuddy 等 stdio MCP 宿主，command 模式）拉起的**独立转发进程**，
 * 不是客户端的一部分——真正内嵌的 MCP 服务在 client/mcp/server/（随 Electron 主进程运行）。
 * 拆分：config.mjs（环境/常量）/ discover.mjs（实例发现）/ launch.mjs（自动拉起）/
 * forward.mjs（RPC 转发）/ 本文件（stdin 逐行读 + 发现拉起闸 + 自愈重试编排）。
 *
 * 行为：
 * 1. env ZHIKE_MCP_HTTP_URL 直连模式（测试/高级用途），否则扫描 5177~5186 GET /health；
 * 2. 全部不可达且未禁用自动拉起 → 自动拉起客户端，轮询 /health ≤ 75s；
 * 3. stdin 每行 JSON-RPC → POST /mcp 透传 → stdout 回写；notification（204）不回写；
 * 4. 自愈：请求失败（ECONNREFUSED 等）→ 重新探测/拉起一次 → 重试一次 → 仍失败则
 *    以 isError 工具结果回写（含可读指引），不静默、不退出。
 *
 * 运行：node client/mcp/bridge/bridge.mjs
 */
import { DIRECT_URL, NO_AUTOLAUNCH, AUTOLAUNCH_WAIT_MS, log } from './config.mjs';
import { discoverUrl } from './discover.mjs';
import { launchClient } from './launch.mjs';
import { postRpc, replyErrorResult } from './forward.mjs';

let mcpUrl = DIRECT_URL;
let ready = false;

/** 发现 + （必要时）自动拉起 + 轮询等待；返回可用的客户端 URL 或 null */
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
    const { id } = msg;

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

    let out = await postRpc(mcpUrl, msg);
    // v18.1 T5：自愈重试 2 次（每次重探测/拉起），仍失败才回写 isError——降低冷启窗口内的偶发超时。
    for (let attempt = 0; out.error && attempt < 2; attempt++) {
      ready = false;
      const found = await ensureUrl();
      if (found) {
        ready = true;
        out = await postRpc(mcpUrl, msg);
      }
    }
    if (out.error) {
      process.stdout.write(JSON.stringify(replyErrorResult(
        id,
        `错误：智客 DTC 客户端 MCP 不可达（${out.error}）。请启动客户端后重试。`,
      )) + '\n');
      return;
    }
    if (out.notification) return;
    process.stdout.write(JSON.stringify(out.body) + '\n');
  } finally {
    pending--;
    maybeExit();
  }
}

let buffer = ''; // 行累积缓冲：一条 JSON-RPC 行可能跨多个 data chunk，必须累积到 \n 再解析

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
