#!/usr/bin/env node
/**
 * zhike-e2e.mjs — 智客 DTC 获客动作链端到端验收（v6 W6-T1，D18）
 *
 * ⚠️ 已过时：stdio MCP 已退役（v18.1，唯一 server 实现迁至 client/mcp/server/ 内嵌 HTTP），
 *    指向的 packages/mcp-server/server.mjs 已不存在，运行会失败；待迁移 HTTP 面后恢复。
 *
 * 六步：取演示评论 → stage 推进(Replied→Messaged) → 导入转线索 → 建跟进 → 读回验证 → 清理复位。
 * 只操作「演示·」前缀数据；结束把 stage 复位为 New（导入产生的 lead 保留为事实记录）。
 * 用法：node zhike-e2e.mjs   （exit 0 = 六步全 PASS）
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const ROOT = process.env.ZHIKE_PROJECT_ROOT || '/Users/ttsaite/Desktop/小Y智客';
const SERVER = join(ROOT, 'packages/mcp-server/server.mjs');

const proc = spawn('node', [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
let id = 0;
const pending = new Map();
proc.stdout.on('data', (buf) => {
  for (const line of buf.toString().split('\n')) {
    if (!line.trim()) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg); pending.delete(msg.id);
    }
  }
});

function send(method, params, isNotif = false) {
  return new Promise((resolve, reject) => {
    const mid = isNotif ? undefined : ++id;
    if (!isNotif) {
      pending.set(mid, resolve);
      setTimeout(() => {
        if (pending.has(mid)) { pending.delete(mid); reject(new Error('timeout ' + method)); }
      }, 15000);
    }
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, ...(isNotif ? {} : { id: mid }) }) + '\n');
    if (isNotif) setTimeout(resolve, 30);
  });
}

async function call(name, args = {}) {
  const r = await send('tools/call', { name, arguments: args });
  if (r.error) throw new Error(name + ': ' + r.error.message);
  try { return JSON.parse(r.result.content[0].text); } catch { return r.result.content[0].text; }
}

const results = [];
function step(n, name, ok, detail = '') {
  results.push(ok);
  console.log('%s  S%d %s%s', ok ? 'PASS' : 'FAIL', n, name, detail ? '（' + detail + '）' : '');
}

try {
  const init = await send('initialize', {
    protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'zhike-e2e', version: '1.0.0' },
  });
  if (!init?.result?.serverInfo) throw new Error('握手失败');
  await send('notifications/initialized', {}, true);

  // S1 取演示评论（复用 seed-demo 注入的数据，不新建）
  const cl = await call('zhike_list_comment_leads', { limit: 50 });
  const demo = (cl.commentLeads || []).find((c) => (c.author_name || '').startsWith('演示·'));
  step(1, '取演示评论', !!demo, demo ? demo.author_name : '库中无演示数据，先跑 seed-demo.mjs --apply');
  if (!demo) throw new Error('无演示数据');

  // S2 stage 推进 New → Replied → Messaged
  let u = await call('zhike_update_comment_lead', { id: demo.id, stage: 'Replied' });
  u = await call('zhike_update_comment_lead', { id: demo.id, stage: 'Messaged' });
  const after = (await call('zhike_list_comment_leads', { limit: 50 })).commentLeads
    .find((c) => c.id === demo.id);
  step(2, 'stage 推进到 Messaged', after?.stage === 'Messaged', 'now=' + after?.stage);

  // S3 导入转线索（幂等：已转会返回既有 leadId）
  const imp = await call('zhike_import_comment_lead', { id: demo.id, grade: 'A' });
  const leadId = imp?.leadId || imp?.lead?.id || imp?.id;
  step(3, '导入转线索', !!leadId, 'leadId=' + leadId);

  // S4 建跟进
  const fu = await call('zhike_add_followup', {
    leadId, note: 'E2E 验收跟进（自动清理标记）',
    nextAt: new Date(Date.now() + 86400000).toISOString(),
  });
  step(4, '建跟进', fu !== undefined && fu !== null, JSON.stringify(fu).slice(0, 60));

  // S5 读回验证
  const lead = await call('zhike_get_lead', { id: leadId });
  const l = lead?.lead ?? lead;
  step(5, '读回验证', !!l && (l.followUpCount ?? l.follow_up_count ?? 0) >= 1,
    'followUpCount=' + (l?.followUpCount ?? l?.follow_up_count));

  // S6 清理复位：stage 回 New（导入指针保留），跟进标记 done
  await call('zhike_update_comment_lead', { id: demo.id, stage: 'New' });
  const restored = (await call('zhike_list_comment_leads', { limit: 50 })).commentLeads
    .find((c) => c.id === demo.id);
  step(6, '清理复位', restored?.stage === 'New', 'stage=' + restored?.stage);

  const pass = results.every(Boolean);
  console.log('E2E 结果：%d/6 PASS → exit %d', results.filter(Boolean).length, pass ? 0 : 1);
  process.exit(pass ? 0 : 1);
} catch (e) {
  console.error('E2E 异常终止：', e.message);
  process.exit(2);
} finally {
  proc.kill();
}
