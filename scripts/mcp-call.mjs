#!/usr/bin/env node
/** 临时辅助：经 bridge.mjs 调 MCP 工具（initialize → tools/call），打印文本结果 */
import { spawn } from 'node:child_process';
const BRIDGE = '/Users/ttsaite/Desktop/小Y智客/packages/mcp-server/bridge.mjs';
const [name, argsJson] = process.argv.slice(2);
if (!name) { console.error('用法: node mcp-call.mjs <tool> [jsonArgs]'); process.exit(2); }
let args = {};
if (argsJson) args = argsJson.startsWith('{') ? JSON.parse(argsJson) : { input: JSON.parse(argsJson) };
const proc = spawn('node', [BRIDGE], { env: { ...process.env, ZHIKE_MCP_NO_AUTOLAUNCH: '0' } });
let buf = ''; const pending = new Map(); let id = 1;
proc.stdout.setEncoding('utf8');
proc.stdout.on('data', c => { buf += c; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i+1);
    if (!l) continue; try { const m = JSON.parse(l); const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m); } } catch {} } });
proc.stderr.on('data', () => {});
const req = (method, params) => new Promise(res => { const i = id++; pending.set(i, res); proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id:i,method,params})+'\n'); });
await req('initialize', { protocolVersion:'2024-11-05', capabilities:{}, clientInfo:{name:'call',version:'0'} });
const res = await req('tools/call', { name, arguments: args });
if (res.error) console.log('ERROR:', JSON.stringify(res.error));
else console.log(res.result?.content?.[0]?.text ?? JSON.stringify(res.result));
proc.kill(); process.exit(0);
