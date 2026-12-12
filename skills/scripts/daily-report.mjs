#!/usr/bin/env node
/**
 * daily-report.mjs — 智客 DTC 获客日报生成（v4 W4-T3，D16）
 *
 * ⚠️ 已过时：stdio MCP 已退役（v18.1，唯一 server 实现迁至 client/mcp/server/ 内嵌 HTTP）。
 *    本脚本指向的 packages/mcp-server/server.mjs 已不存在，运行会失败；
 *    日报功能现由 zhike_daily_report MCP 工具 / schedule daily-report 任务承载。
 *    如需命令行日报，改为经 client/mcp/bridge/bridge.mjs 调 HTTP 工具面。
 *
 * （原实现）通过 MCP stdio 连接 zhike-dtc server 取数（stats / 评论线索 / CRM 线索），
 * 渲染 Markdown 日报到 工作流/日报/获客日报-YYYY-MM-DD.md。
 * 用法：node daily-report.mjs [输出目录]   （默认 /Users/ttsaite/Desktop/小Y智客/工作流/日报）
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.env.ZHIKE_PROJECT_ROOT || '/Users/ttsaite/Desktop/小Y智客';
const SERVER = join(ROOT, 'packages/mcp-server/server.mjs');
const OUTDIR = process.argv[2] || join(ROOT, '工作流/日报');

const proc = spawn('node', [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
let id = 0;
const pending = new Map();
const notifWaiters = [];

proc.stdout.on('data', (buf) => {
  for (const line of buf.toString().split('\n')) {
    if (!line.trim()) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg); pending.delete(msg.id);
    } else if (msg.id === undefined && msg.method) {
      for (const w of notifWaiters.splice(0)) w(msg);
    }
  }
});

function send(method, params, isNotif = false) {
  return new Promise((resolve, reject) => {
    const mid = isNotif ? undefined : ++id;
    if (!isNotif) pending.set(mid, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, ...(isNotif ? {} : { id: mid }) }) + '\n');
    if (isNotif) setTimeout(resolve, 30);
    setTimeout(() => { if (!isNotif && pending.has(mid)) { pending.delete(mid); reject(new Error('timeout ' + method)); } }, 15000);
  });
}

async function call(name, args = {}) {
  const r = await send('tools/call', { name, arguments: args });
  if (r.error) throw new Error(name + ': ' + r.error.message);
  return JSON.parse(r.result.content[0].text);
}

try {
  const init = await send('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {}, clientInfo: { name: 'daily-report', version: '1.0.0' },
  });
  if (!init?.result?.serverInfo) throw new Error('initialize 握手失败');
  await send('notifications/initialized', {}, true);

  const stats = await call('zhike_stats');
  const comments = await call('zhike_list_comment_leads', { limit: 20 });
  const leads = await call('zhike_list_leads', { limit: 50 });

  const s = stats ?? {};
  const cl = comments?.commentLeads ?? comments?.items ?? [];
  const ld = leads?.leads ?? leads?.items ?? [];

  const hot = cl.filter((c) => (c.intent_score ?? 0) >= 70)
    .sort((a, b) => (b.intent_score ?? 0) - (a.intent_score ?? 0)).slice(0, 5);
  const due = ld.filter((l) => l.nextFollowUp && l.status === 'Following');

  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    `# 获客日报（${today}）`,
    '',
    `> 生成：zhike-leads daily-report（zhike-dtc MCP）`,
    '',
    '## 一、概览',
    '',
    `| 指标 | 数值 |`,
    `|---|---|`,
    `| CRM 线索 | ${s.leads?.total ?? ld.length} |`,
    `| 社媒评论线索 | ${s.commentLeads?.total ?? cl.length} |`,
    `| 高意向评论（≥70 分） | ${hot.length} |`,
    `| 今日待跟进（Following 且有下次时间） | ${due.length} |`,
    '',
    '## 二、高意向评论 TOP',
    '',
    hot.length ? ['| 分 | 平台 | 作者 | 摘要 | 建议 DM |',
      '|---|---|---|---|---|',
      ...hot.map((c) => `| ${c.intent_score} | ${c.platform} | ${c.author_name} | ${(c.summary || c.comment_text || '').slice(0, 40)} | ${(c.suggested_dm || '').slice(0, 40)} |`)].join('\n')
      : '（暂无 ≥70 分评论）',
    '',
    '## 三、待跟进线索',
    '',
    due.length ? ['| 线索 | 等级 | 下次跟进 | 需求 |',
      '|---|---|---|---|',
      ...due.slice(0, 10).map((l) => `| ${l.name} | ${l.grade} | ${(l.nextFollowUp || '').slice(0, 16)} | ${(l.demand || '').slice(0, 30)} |`)].join('\n')
      : '（无待跟进）',
    '',
  ];

  mkdirSync(OUTDIR, { recursive: true });
  const out = join(OUTDIR, `获客日报-${today}.md`);
  writeFileSync(out, lines.join('\n'), 'utf-8');
  console.log('日报已生成：%s（线索 %d / 评论 %d / 高意向 %d / 待跟进 %d）',
    out, ld.length, cl.length, hot.length, due.length);
  process.exit(0);
} catch (e) {
  console.error('日报生成失败：', e.message);
  process.exit(1);
} finally {
  proc.kill();
}
