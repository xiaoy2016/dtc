#!/usr/bin/env node
/**
 * collect.mjs — WorkBuddy 一键调度「扩展桥采集任务」（zhike-leads skill）
 *
 * v18.1 重写：旧版依赖已删除的 RPA 工具（zhike_rpa_start/status/comments/accounts_*），
 * 唯一采集通道已改为「本地 Chrome 扩展 + WebSocket 桥」。本脚本走真实工具链：
 *   zhike_ext_status → zhike_ext_task_run(ruleId + urls) → 轮询 zhike_task_status → zhike_dataset_list 汇总。
 *
 * 用法：
 *   node collect.mjs --rule <ruleId> --urls "url1,url2" [--campaign <id>] [--max-minutes 10]
 *
 * 前置（WorkBuddy 负责）：先用 zhike_ext_snapshot 校准目标页结构、zhike_rule_set 建规则拿到 ruleId；
 * 目标 URL 需在本地 Chrome 打开或可由扩展导航。浏览器桥未连接会明确报错。
 *
 * 退出码：0 成功收口；2 需要用户配合（扩展未连接/登录墙）；1 异常。
 */
import { spawn } from 'node:child_process';

const BRIDGE_PATH = process.env.ZHIKE_BRIDGE
  || '/Users/ttsaite/Desktop/小Y智客/client/mcp/bridge/bridge.mjs';

function parseArgs(argv) {
  const a = { ruleId: '', urls: [], campaignId: '', maxMinutes: 10 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--rule') a.ruleId = argv[++i] || '';
    else if (argv[i] === '--urls') a.urls = (argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (argv[i] === '--campaign') a.campaignId = argv[++i] || '';
    else if (argv[i] === '--max-minutes') a.maxMinutes = Number(argv[++i]) || 10;
  }
  return a;
}

/** 经桥接器调一次 MCP 工具（每次新进程，bridge 无粘性会话） */
function callTool(name, args = {}, timeoutMs = 40000) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [BRIDGE_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error(`调用 ${name} 超时`)); }, timeoutMs);
    proc.stdout.on('data', (c) => { out += c.toString(); });
    proc.stderr.on('data', () => {});
    proc.on('close', () => {
      clearTimeout(timer);
      const last = out.trim().split('\n').filter(Boolean).at(-1);
      if (!last) return reject(new Error(`${name} 无应答`));
      try {
        const r = JSON.parse(last).result ?? {};
        const text = r.content?.[0]?.text ?? '';
        let json = null;
        try { json = JSON.parse(text); } catch { /* 非文本结果 */ }
        resolve({ isError: Boolean(r.isError), text, json });
      } catch (e) { reject(new Error(`${name} 应答解析失败：${e.message}`)); }
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    proc.stdin.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ruleId || args.urls.length === 0) {
    console.error('用法：node collect.mjs --rule <ruleId> --urls "url1,url2" [--campaign <id>] [--max-minutes 10]');
    console.error('ruleId 由 WorkBuddy 用 zhike_ext_snapshot 校准 + zhike_rule_set 建规则后取得。');
    process.exit(1);
  }

  // 1. 扩展桥状态前置检查
  const status = await callTool('zhike_ext_status').catch((e) => ({ isError: true, text: e.message }));
  const connected = status.json?.connected === true || status.json?.bridge?.connected === true;
  if (!connected) {
    console.error('❌ 浏览器桥未连接。请在本地 Chrome 启用扩展并确认客户端在线（zhike_ext_status），再重跑。');
    process.exit(2);
  }
  console.log(`✅ 扩展桥已连接：${JSON.stringify(status.json).slice(0, 160)}`);

  // 2. 下发采集任务（立即返回 taskId，后台执行）
  const run = await callTool('zhike_ext_task_run', { ruleId: args.ruleId, urls: args.urls });
  if (run.isError) {
    console.error(`❌ 下发任务失败：${run.text}`);
    process.exit(1);
  }
  const taskId = run.json?.taskId;
  console.log(`🚀 任务已下发：${taskId}（${args.urls.length} 个 URL，后台执行）`);

  // 3. 轮询进度（每轮 3s）
  const deadline = Date.now() + args.maxMinutes * 60_000;
  let final = null;
  while (Date.now() < deadline) {
    await sleep(3000);
    const st = await callTool('zhike_task_status', { taskId });
    if (st.isError) { console.error(`❌ 查询进度失败：${st.text}`); process.exit(1); }
    const t = st.json?.task ?? st.json;
    final = { status: t?.status, total: t?.total, done: t?.done, failed: t?.failed, collected: t?.collected, skipped: t?.skipped };
    process.stdout.write(`   … ${final.status}｜${final.done}/${final.total} 项｜采集 ${final.collected ?? '-'}\r`);
    if (['Done', 'Failed', 'Paused'].includes(final.status)) break;
  }
  console.log('');
  if (!final || !['Done', 'Failed', 'Paused'].includes(final.status)) {
    console.error('❌ 轮询超时，任务可能仍在后台执行。用 zhike_task_status 继续跟进。');
    process.exit(1);
  }

  // 4. 汇总采集结果
  const ds = await callTool('zhike_dataset_list', { taskId, limit: 500 });
  const records = ds.json?.records ?? ds.json?.items ?? [];
  console.log(`✅ 任务收口：${final.status}｜完成 ${final.done}/${final.total}｜失败 ${final.failed ?? 0}｜采集 ${records.length} 条`);
  if (records.length) {
    console.log('   样本（前 5 条）：');
    for (const rec of records.slice(0, 5)) {
      const r = rec.record ?? rec.recordJson ?? {};
      console.log(`   · ${String(r.author ?? r.authorName ?? r.title ?? '?').slice(0, 30)}：${String(r.text ?? r.comment ?? r.content ?? '').slice(0, 50)}`);
    }
  } else {
    console.log('   （本次无采集记录——检查选择器是否失配、页面是否需登录，可用 zhike_ext_snapshot 复核）');
  }
  if (final.failed > 0) console.log(`   ⚠️  ${final.failed} 项失败，可用 zhike_task_retry 重试 failed 项。`);
  console.log('   下一步：WorkBuddy 用 zhike_assess_conversion(subjectRef) 逐条判断，再写线索+策略（§3B F3→F4）。');
  process.exit(0);
}

main().catch((e) => { console.error(`❌ 异常：${e.message}`); process.exit(1); });
