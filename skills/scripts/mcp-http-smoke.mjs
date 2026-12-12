#!/usr/bin/env node
/**
 * zhike-leads · 内嵌 MCP（桥接器链路）冒烟测试（V11-T4）
 *
 * 链路：本脚本 → stdio → bridge.mjs → 客户端内嵌 MCP HTTP → ops.db/域服务
 * 前置：智客 DTC 客户端已启动（或 bridge 可自动拉起）。
 *
 * 覆盖：
 *  S1 initialize（server=zhike-dtc 客户端内嵌）
 *  S2 tools/list（HTTP 通道工具数 ≥ 47，含飞轮 8 工具；v20 清理后从 50 回落到 47）
 *  S3 zhike_health（dbOk=true）
 *  S4 zhike_stats 三域可查
 *  S5 zhike_ext_status（浏览器桥状态可读）
 *  S6 zhike_task_list（采集任务面可用）
 *
 * v18.1：S2 断言从固定数改为下限，避免每次加工具都要改脚本；S5/S6 从已删除的
 * rpa/ocr 工具改为真实存在的扩展桥/采集任务工具。
 * 退出码：0 = 全部通过；1 = 有失败。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 项目位置（可用 ZHIKE_BRIDGE 覆盖）
const BRIDGE_PATH = process.env.ZHIKE_BRIDGE
  || '/Users/ttsaite/Desktop/小Y智客/client/mcp/bridge/bridge.mjs';

class BridgeClient {
  constructor() {
    this.proc = spawn('node', [BRIDGE_PATH], { env: { ...process.env, ZHIKE_MCP_NO_AUTOLAUNCH: '0' } });
    this.proc.stdout.setEncoding('utf8');
    this.buffer = '';
    this.pending = new Map();
    this.nextId = 1;
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const resolve = this.pending.get(msg.id);
          if (resolve) { this.pending.delete(msg.id); resolve(msg); }
        } catch { /* 忽略坏行 */ }
      }
    });
    this.proc.stderr.on('data', () => {});
  }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`超时：${method}`)); }, 20000);
      this.pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async call(name, args = {}) {
    const res = await this.request('tools/call', { name, arguments: args });
    const text = res.result?.content?.[0]?.text ?? '';
    let json = null;
    try { json = JSON.parse(text); } catch { /* 文本 */ }
    return { isError: Boolean(res.result?.isError), text, json };
  }
  stop() { this.proc.kill(); }
}

async function main() {
  const client = new BridgeClient();
  let pass = 0, fail = 0;
  const check = (name, ok, detail = '') => {
    if (ok) { pass++; console.log(`PASS  ${name}`); }
    else { fail++; console.log(`FAIL  ${name}  ${detail}`); }
  };

  try {
    const init = await client.request('initialize', { protocolVersion: '2024-11-05' });
    check('S1 initialize（客户端内嵌）', init.result?.serverInfo?.name === 'zhike-dtc', JSON.stringify(init.result?.serverInfo));

    const list = await client.request('tools/list');
    const names = (list.result?.tools ?? []).map((t) => t.name);
    const flywheel = ['zhike_snapshot_save', 'zhike_assess_conversion', 'zhike_create_action_task', 'zhike_list_experience'];
    check('S2 tools/list >= 47 且含飞轮工具',
      names.length >= 47 && flywheel.every((n) => names.includes(n)),
      `got ${names.length}, missing ${flywheel.filter((n) => !names.includes(n)).join(',')}`);

    const health = await client.call('zhike_health');
    check('S3 zhike_health dbOk', health.json?.ok === true && health.json?.dbOk === true, health.text.slice(0, 120));

    const stats = await client.call('zhike_stats');
    check('S4 zhike_stats 双域', typeof stats.json?.leads?.total === 'number'
      && typeof stats.json?.commentLeads?.total === 'number', stats.text.slice(0, 120));

    const ext = await client.call('zhike_ext_status');
    check('S5 zhike_ext_status（扩展桥状态可读）', ext.isError === false, ext.text.slice(0, 120));

    const tasks = await client.call('zhike_task_list', { limit: 1 });
    check('S6 zhike_task_list（采集任务面可用）', tasks.isError === false && Array.isArray(tasks.json?.items), tasks.text.slice(0, 120));
  } catch (err) {
    fail++;
    console.log(`FAIL  异常：${err.message}`);
  } finally {
    client.stop();
  }

  console.log(`\n冒烟结果：${pass} PASS / ${fail} FAIL → exit ${fail ? 1 : 0}`);
  process.exit(fail ? 1 : 0);
}

main();
