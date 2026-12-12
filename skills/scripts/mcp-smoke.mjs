#!/usr/bin/env node
/**
 * mcp-smoke.mjs — 智客 DTC MCP 冒烟测试（v3 W3-T4 / 03 §C3）
 *
 * ⚠️ 已过时：stdio MCP 已退役（v18.1，唯一 server 实现迁至 client/mcp/server/ 内嵌 HTTP），
 *    指向的 packages/mcp-server/server.mjs 已不存在；HTTP 面冒烟用 mcp-http-smoke.mjs。
 *
 * 四步判据（全过 exit 0，任一失败 exit 1 + 定位信息）：
 *   S1 server 启动 + initialize 握手
 *   S2 tools/list 含全部 zhike_* 工具（≥12）
 *   S3 tools/call zhike_db_info：dbPath 含 ops.db 且表清单非空
 *   S4 tools/call zhike_stats + zhike_list_comment_leads：结构可用
 * 用法：node mcp-smoke.mjs [--server /path/to/server.mjs]
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_SERVER = "/Users/ttsaite/Desktop/小Y智客/packages/mcp-server/server.mjs";
const args = process.argv.slice(2);
const serverIdx = args.indexOf("--server");
const SERVER = serverIdx >= 0 ? args[serverIdx + 1] : DEFAULT_SERVER;
const PROTOCOL = "2024-11-05";

let proc;
let nextId = 1;
const pending = new Map();
let buf = "";

function send(method, params) {
  const id = nextId++;
  const msg = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.stdin.write(msg);
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`超时：${method}`)); }
    }, 15000);
  });
}

function onLine(line) {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  }
}

const results = [];
function check(name, ok, detail) {
  results.push([name, ok, detail]);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `（${detail}）` : ""}`);
}

try {
  proc = spawn("node", [SERVER], { stdio: ["pipe", "pipe", "pipe"] });
  let stderrTail = "";
  proc.stderr.on("data", (d) => { stderrTail += d.toString(); });
  proc.stdout.on("data", (d) => {
    buf += d.toString();
    const lines = buf.split("\n");
    buf = lines.pop();
    lines.forEach(onLine);
  });

  // S1 initialize
  const init = await send("initialize", {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: "zhike-leads-smoke", version: "1.0.0" },
  });
  const ok1 = !!init && !!init.serverInfo;
  check("S1 initialize 握手", ok1, ok1 ? `server=${init.serverInfo.name}` : "无 serverInfo");
  proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  // S2 tools/list
  const tl = await send("tools/list", {});
  const tools = (tl.tools || []).map((t) => t.name);
  const ok2 = tools.filter((n) => n.startsWith("zhike_")).length >= 12;
  check("S2 tools/list", ok2, `${tools.length} 个工具：${tools.join(", ")}`);

  // S3 db_info
  const db = await send("tools/call", { name: "zhike_db_info", arguments: {} });
  const dbText = db.content?.map((c) => c.text).join("") || "{}";
  const dbJson = JSON.parse(dbText);
  const ok3 = (dbJson.dbPath || "").includes("ops.db") && (dbJson.tables || []).length > 0;
  check("S3 zhike_db_info 连库", ok3, ok3 ? `${dbJson.dbPath}（${dbJson.tables.length} 张表）` : dbText);

  // S4 stats + comment_leads
  const st = await send("tools/call", { name: "zhike_stats", arguments: {} });
  const stJson = JSON.parse(st.content?.map((c) => c.text).join("") || "{}");
  const ok4a = stJson.leads && stJson.commentLeads;
  const cl = await send("tools/call", { name: "zhike_list_comment_leads", arguments: { limit: 3 } });
  const clJson = JSON.parse(cl.content?.map((c) => c.text).join("") || "{}");
  const ok4b = Array.isArray(clJson.items ?? clJson.leads ?? clJson.commentLeads ?? []);
  check("S4 stats + 社媒评论线索可查", ok4a && ok4b,
    `线索 ${stJson.leads?.total ?? "?"} / 评论线索 ${stJson.commentLeads?.total ?? "?"}`);

  proc.kill();
  const failed = results.filter((r) => !r[1]);
  console.log(`冒烟结果：${results.length - failed.length}/${results.length} PASS${failed.length ? " → exit 1" : " → exit 0"}`);
  process.exit(failed.length ? 1 : 0);
} catch (e) {
  console.error(`❌ 冒烟中断：${e.message}`);
  if (proc) proc.kill();
  process.exit(1);
}
