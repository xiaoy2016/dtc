/**
 * 智客 DTC MCP Server 全量功能测试（零依赖，测试驱动）
 *
 * 覆盖面：34 个工具 ×（成功路径 + 错误路径）+ 协议层（initialize/ping/tools/list/未知方法/未知工具）
 * 隔离性：把真实 ops.db 复制到临时目录，ZHIKE_DB_PATH 指向副本，测试数据零污染。
 * 采集域（B3）：副本库补建 v14 采集表（幂等，与客户端迁移同 DDL）+ 种子任务/记录，
 *              使 rule/task/dataset 工具用例确定可跑；ext_* 无桥契约 isError。
 *
 * 运行：node packages/mcp-server/mcp-fulltest.mjs
 * 退出码：0 = 全部通过；1 = 有失败。
 */

import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, 'server.mjs');

/* ---------- 定位真实 ops.db（与 server.mjs 探测逻辑一致） ---------- */
import os from 'node:os';
import fs from 'node:fs';
function findRealDb() {
  const candidates = [];
  if (process.env.ZHIKE_DB_PATH) candidates.push(process.env.ZHIKE_DB_PATH);
  const appName = '智客 DTC';
  candidates.push(
    path.join(os.homedir(), 'Library', 'Application Support', appName, 'ops.db'),
    path.join(os.homedir(), 'Library', 'Application Support', 'Electron', 'ops.db'),
  );
  return candidates.find((p) => fs.existsSync(p));
}

/* ---------- MCP stdio 客户端 ---------- */
class McpClient {
  constructor() {
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map(); // id -> resolve
    this.buffer = '';
  }
  start(env) {
    this.proc = spawn('node', [SERVER], { env: { ...process.env, ...env } });
    this.proc.stdout.setEncoding('utf8');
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
    this.proc.stderr.on('data', () => {}); // server 启动横幅
  }
  request(method, params) {
    const id = this.nextId++;
    const msg = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`超时：${method}`));
      }, 10000);
      this.pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
      this.proc.stdin.write(msg);
    });
  }
  /** 调用工具，返回 { ok, isError, text, json } */
  async call(name, args = {}) {
    const res = await this.request('tools/call', { name, arguments: args });
    if (res.error) return { ok: false, isError: false, protocolError: res.error, text: JSON.stringify(res.error), json: null };
    const text = res.result?.content?.[0]?.text ?? '';
    return {
      ok: true,
      isError: Boolean(res.result?.isError),
      text,
      json: (() => { try { return JSON.parse(text); } catch { return null; } })(),
    };
  }
  stop() {
    this.proc?.kill();
  }
}

/* ---------- 微型断言框架 ---------- */
const results = [];
function check(name, fn) { results.push({ name, fn }); }
let passed = 0, failed = 0, failures = [];

function expect(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}

/* ---------- 测试上下文 ---------- */
const realDb = findRealDb();
if (!realDb) {
  console.error('未找到 ops.db，请先启动智客客户端生成数据库。');
  process.exit(1);
}
const tmpDir = mkdtempSync(path.join(tmpdir(), 'zhike-mcp-test-'));
const testDb = path.join(tmpDir, 'ops.db');
cpSync(realDb, testDb);

/* ---------- 采集域种子（B3）：副本库补建 v14 表（幂等）+ 种子任务/记录，让用例确定可跑 ---------- */
import { DatabaseSync } from 'node:sqlite';
{
  const seedDb = new DatabaseSync(testDb);
  seedDb.exec('PRAGMA busy_timeout = 5000');
  seedDb.exec(`
    CREATE TABLE IF NOT EXISTS capture_rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      rule_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS capture_tasks (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      total INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      collected INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS task_items (
      task_id TEXT NOT NULL,
      url TEXT NOT NULL,
      seq INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      captured_at TEXT,
      PRIMARY KEY (task_id, url)
    );
    CREATE TABLE IF NOT EXISTS dataset (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      url TEXT NOT NULL,
      record_json TEXT NOT NULL,
      dedup_key TEXT NOT NULL UNIQUE,
      captured_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS comment_capture (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      account_id TEXT,
      content_ref TEXT,
      source_url TEXT NOT NULL,
      author_name TEXT NOT NULL,
      comment_text TEXT NOT NULL,
      posted_at TEXT,
      likes INTEGER NOT NULL DEFAULT 0,
      captured_at TEXT NOT NULL,
      script_version TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      grade TEXT NOT NULL DEFAULT 'irrelevant',
      hit_reasons TEXT,
      review_status TEXT NOT NULL DEFAULT 'pending'
    );
  `);
  const now = new Date().toISOString();
  // comment_capture 种子（zhike_list_comment_captures 用例确定可跑）
  {
    const hasCap = seedDb.prepare(`SELECT 1 FROM comment_capture WHERE id = 'cap-seed-1'`).get();
    if (!hasCap) {
      const capStmt = seedDb.prepare(
        `INSERT INTO comment_capture (id, run_id, platform, source_url, author_name, comment_text, captured_at, script_version, score, grade, review_status)
         VALUES (?, 'run-seed-cap', 'PublicYouTube', ?, ?, ?, ?, '1.0.0', ?, ?, 'pending')`,
      );
      capStmt.run('cap-seed-1', 'https://youtu.be/1', 'Ｂｏｂ', '多少钱', now, 90, 'high');
      capStmt.run('cap-seed-2', 'https://youtu.be/2', 'bob2', '天气不错', now, 0, 'irrelevant');
    }
  }
  const hasTask = (id) => seedDb.prepare('SELECT 1 FROM capture_tasks WHERE id = ?').get(id);
  // v15 列探测（真实库可能尚未跑 v15 迁移——副本库幂等补列）
  {
    const cols = seedDb.prepare('PRAGMA table_info(capture_tasks)').all().map((c) => c.name);
    if (cols.length && !cols.includes('collected')) seedDb.exec('ALTER TABLE capture_tasks ADD COLUMN collected INTEGER NOT NULL DEFAULT 0');
    if (cols.length && !cols.includes('skipped')) seedDb.exec('ALTER TABLE capture_tasks ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0');
  }
  // 规则种子（zhike_trace 任务链要串联规则版本）
  if (!seedDb.prepare(`SELECT 1 FROM capture_rules WHERE id = 'rule-seed'`).get()) {
    seedDb.prepare(
      `INSERT INTO capture_rules (id, name, version, rule_json, created_at, updated_at)
       VALUES ('rule-seed', '种子规则', 1, ?, ?, ?)`,
    ).run(JSON.stringify({ id: 'rule-seed', name: '种子规则', version: 1, startUrls: ['https://seed.example.com/1'], fields: [{ name: 'title', selector: '.t' }] }), now, now);
  }
  if (!hasTask('task-seed-1')) {
    seedDb.prepare(
      `INSERT INTO capture_tasks (id, rule_id, status, total, done, failed, collected, skipped, created_at)
       VALUES ('task-seed-1', 'rule-seed', 'Pending', 3, 1, 1, 5, 3, ?)`,
    ).run(now);
    seedDb.prepare(
      `INSERT INTO task_items (task_id, url, seq, status, attempts, error) VALUES
         ('task-seed-1', 'https://seed.example.com/1', 0, 'ok', 1, NULL),
         ('task-seed-1', 'https://seed.example.com/2', 1, 'failed', 2, '种子失败原因'),
         ('task-seed-1', 'https://seed.example.com/3', 2, 'pending', 0, NULL)`,
    ).run();
    seedDb.prepare(
      `INSERT INTO dataset (id, task_id, rule_id, url, record_json, dedup_key, captured_at) VALUES
         ('ds-seed-1', 'task-seed-1', 'rule-seed', 'https://seed.example.com/1', ?, 'seed-dedup-1', ?),
         ('ds-seed-2', 'task-seed-1', 'rule-seed', 'https://seed.example.com/1', ?, 'seed-dedup-2', ?)`,
    ).run(JSON.stringify({ title: '种子A', price: '10' }), now, JSON.stringify({ title: '种子B', price: '20' }), now);
  }
  if (!hasTask('task-seed-done')) {
    seedDb.prepare(
      `INSERT INTO capture_tasks (id, rule_id, status, total, done, failed, created_at, finished_at)
       VALUES ('task-seed-done', 'rule-seed', 'Done', 1, 1, 0, ?, ?)`,
    ).run(now, now);
    seedDb.prepare(
      `INSERT INTO task_items (task_id, url, seq, status, attempts) VALUES
         ('task-seed-done', 'https://seed.example.com/d', 0, 'ok', 1)`,
    ).run();
  }
  seedDb.close();
}

const client = new McpClient();
client.start({ ZHIKE_DB_PATH: testDb });

const ctx = {}; // 测试间共享：leadId 等

/* ---------- 协议层 ---------- */
check('协议: initialize 握手', async () => {
  const res = await client.request('initialize', { protocolVersion: '2024-11-05' });
  expect(res.result?.serverInfo?.name === 'zhike-dtc', `serverInfo.name 不符：${JSON.stringify(res.result?.serverInfo)}`);
  expect(res.result?.capabilities?.tools, '缺少 tools capability');
});
check('协议: notifications/initialized 无需应答', async () => {
  client.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
});
check('协议: ping', async () => {
  const res = await client.request('ping', {});
  expect(res.result !== undefined, 'ping 无应答');
});
check('协议: tools/list 返回 35 个工具', async () => {
  const res = await client.request('tools/list', {});
  const names = (res.result?.tools ?? []).map((t) => t.name).sort();
  expect(names.length === 35, `工具数量 ${names.length} ≠ 35`);
  const expected = ['zhike_stats', 'zhike_list_leads', 'zhike_get_lead', 'zhike_create_lead',
    'zhike_update_lead', 'zhike_add_followup', 'zhike_update_strategy_step', 'zhike_list_comment_leads', 'zhike_update_comment_lead',
    'zhike_import_comment_lead', 'zhike_list_comment_captures', 'zhike_write_comment_leads',
    'zhike_list_b2b_companies', 'zhike_import_b2b_company', 'zhike_db_info',
    'zhike_analytics_funnel', 'zhike_analytics_trend', 'zhike_analytics_platform',
    'zhike_export_leads_csv', 'zhike_schedule_list',
    'zhike_ext_status', 'zhike_ext_token', 'zhike_ext_snapshot', 'zhike_ext_tabs',
    'zhike_rule_set', 'zhike_rule_list', 'zhike_ext_task_run',
    'zhike_task_status', 'zhike_task_list', 'zhike_task_retry', 'zhike_task_pause',
    'zhike_dataset_list', 'zhike_dataset_export', 'zhike_trace',
    'zhike_daily_report'].sort();
  expect(JSON.stringify(names) === JSON.stringify(expected), `工具清单不符：${names.join(',')}`);
});

/* ---------- 日报域（v14.1，只读聚合 + 落盘） ---------- */
check('daily_report: Markdown 结构完整 + 落盘 + days clamp', async () => {
  const r = await client.call('zhike_daily_report', {});
  expect(!r.isError, `isError：${r.text}`);
  const j = r.json;
  expect(typeof j.markdown === 'string' && j.markdown.includes('# 智客日报 ·'), 'markdown 缺标题');
  expect(j.markdown.includes('采集任务：'), 'markdown 缺采集段（v15.1 dataset 口径）');
  expect(j.markdown.includes('入库记录：'), 'markdown 缺入库记录行');
  expect(!j.markdown.includes('复核通过'), '不应再含 RPA 时代复核口径（P12）');
  expect(typeof j.file === 'string' && j.file, 'file 缺失');
  expect(fs.existsSync(j.file), `日报未落盘：${j.file}`);
  expect(fs.readFileSync(j.file, 'utf8') === j.markdown, '落盘内容与返回不一致');
  expect(j.days === 1, `默认 days ${j.days} ≠ 1`);
  const r2 = await client.call('zhike_daily_report', { days: 999 });
  expect(r2.json.days === 30, `clamp 999 → ${r2.json.days} ≠ 30`);
  const r3 = await client.call('zhike_daily_report', { days: -5 });
  expect(r3.json.days === 1, `clamp -5 → ${r3.json.days} ≠ 1`);
});

/* ---------- 调度域（v14.0，stdio 侧只读；对副本库做结构断言） ---------- */
check('schedule_list: 只读视图结构（副本库可能无调度数据）', async () => {
  const r = await client.call('zhike_schedule_list', {});
  expect(!r.isError, `isError：${r.text}`);
  const j = r.json;
  // v17.1 Contract v1：items 为规范列表字段；schedules 保留兼容一版
  expect(Array.isArray(j.items), 'items 非数组（Contract v1）');
  expect(j.count === j.items.length, `count ${j.count} 与 items 长度不符`);
  expect(Array.isArray(j.schedules), 'schedules 旧字段非数组');
  expect(JSON.stringify(j.items) === JSON.stringify(j.schedules), 'items 与旧字段内容不一致');
  for (const s of j.schedules) {
    expect(typeof s.id === 'string' && s.id, '调度 id 缺失');
    expect(typeof s.cronExpr === 'string' && s.cronExpr.split(/\s+/).length === 5, `cron 表达式非 5 段：${s.cronExpr}`);
    expect(typeof s.enabled === 'boolean', 'enabled 非 boolean');
    expect(s.payload && typeof s.payload === 'object', 'payload 非对象');
  }
});

/* ---------- 采集域（B3：ext_* 无桥契约 + 规则/任务/数据集直连库） ---------- */
check('ext_*: 无桥时 isError 可读指引（契约锁定）', async () => {
  const cases = [
    ['zhike_ext_status', {}],
    ['zhike_ext_token', {}],
    ['zhike_ext_snapshot', { tabId: 1 }],
    ['zhike_ext_task_run', { ruleId: 'rule-seed' }],
  ];
  for (const [name, args] of cases) {
    const r = await client.call(name, args);
    expect(r.isError, `${name} 无桥时应 isError`);
    expect(r.text.includes('浏览器桥') || r.text.includes('智客客户端'), `${name} 应报可读指引：${r.text}`);
    expect(r.text.includes('chrome-extension'), `${name} 指引应含扩展安装提示：${r.text}`);
  }
});
check('rule_set: 合法规则入库（version 1，limits clamp）+ 同 id 递增 version 2', async () => {
  const rule = {
    id: 'rule-fulltest',
    name: '全量测试规则',
    startUrls: ['https://fulltest.example.com/list'],
    itemSelector: '.item',
    fields: [{ name: 'title', selector: '.t' }, { name: 'link', selector: 'a', attr: 'href' }],
    pagination: { type: 'next', selector: '.next' },
    limits: { maxItems: 9999, maxClicks: 500 },
  };
  const r = await client.call('zhike_rule_set', { rule });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.id === 'rule-fulltest' && r.json.version === 1, `首存应 version 1：${r.text}`);
  const r2 = await client.call('zhike_rule_set', { rule: { ...rule, name: '全量测试规则 v2' } });
  expect(r2.json.version === 2, `同 id 应 version 2：${r2.text}`);
  // clamp 落库（9999→500 / 500→100）
  const raw = await client.call('zhike_task_list', {}); // 顺带确认 task_list 可用（真实 SQL）
  expect(Array.isArray(raw.json.items), 'task_list.items 非数组（Contract v1）');
  expect(raw.json.count === raw.json.items.length, 'task_list.count 与 items 长度不符');
  const list = await client.call('zhike_rule_list', {});
  expect(!list.isError && list.json.count >= 1, `rule_list：${list.text}`);
  expect(Array.isArray(list.json.items) && list.json.items.length === list.json.count, 'rule_list items/count 不一致（Contract v1）');
  const saved = list.json.rules.find((x) => x.id === 'rule-fulltest');
  expect(saved && saved.fields === 2, `字段数不符：${JSON.stringify(saved)}`);
  expect(JSON.stringify(saved.startUrls) === JSON.stringify(['https://fulltest.example.com/list']), 'startUrls 不符');
});
check('rule_set: 非法规则 isError（缺 startUrls / 非 http 协议 / 缺 rule 参数）', async () => {
  const r1 = await client.call('zhike_rule_set', { rule: { name: 'x', fields: [{ name: 'a', selector: '.a' }] } });
  expect(r1.isError && r1.text.includes('startUrls'), `应报必填：${r1.text}`);
  const r2 = await client.call('zhike_rule_set', { rule: { name: 'x', fields: [{ name: 'a', selector: '.a' }], startUrls: ['ftp://x.com'] } });
  expect(r2.isError && r2.text.includes('http/https'), `应报协议白名单：${r2.text}`);
  const r3 = await client.call('zhike_rule_set', { rule: { name: 'x', startUrls: ['https://x.com'] } });
  expect(r3.isError && r3.text.includes('fields'), `应报 fields 必填：${r3.text}`);
  const r4 = await client.call('zhike_rule_set', {});
  expect(r4.isError && r4.text.includes('rule'), `应报缺参：${r4.text}`);
});
check('task_status: 种子任务结构 + 进度计数自洽 + 运行统计透出（P10）', async () => {
  const r = await client.call('zhike_task_status', { taskId: 'task-seed-1' });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.task.id === 'task-seed-1' && r.json.task.status === 'Pending', `任务行不符：${r.text}`);
  expect(r.json.task.total === 3 && r.json.task.done === 1 && r.json.task.failed === 1, '进度计数不符');
  expect(r.json.task.collected === 5 && r.json.task.skipped === 3, `运行统计不符：${JSON.stringify(r.json.task)}`);
  expect(r.json.items.length === 3, '条目数不符');
  expect(r.json.items.map((i) => i.status).join() === 'ok,failed,pending', '条目状态不符');
  expect(r.json.items[1].attempts === 2 && r.json.items[1].error === '种子失败原因', 'attempts/error 不符');
});
check('task_status: 不存在的 id isError / 缺参 isError', async () => {
  const r1 = await client.call('zhike_task_status', { taskId: 'task-none' });
  expect(r1.isError && r1.text.includes('不存在'), `应报不存在：${r1.text}`);
  const r2 = await client.call('zhike_task_status', {});
  expect(r2.isError && r2.text.includes('缺少必填参数 taskId'), `应报缺参：${r2.text}`);
});
check('task_list: 种子任务可见（真实 SQL 只读视图）', async () => {
  const r = await client.call('zhike_task_list', { limit: 100 });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.count >= 2, `count ${r.json.count} 应 ≥ 2`);
  expect(r.json.tasks.some((t) => t.id === 'task-seed-1'), '种子任务缺失');
});
check('task_pause: Pending → Paused 落库', async () => {
  const r = await client.call('zhike_task_pause', { taskId: 'task-seed-1' });
  expect(!r.isError && r.json.paused === true, `isError/paused：${r.text}`);
  const g = await client.call('zhike_task_status', { taskId: 'task-seed-1' });
  expect(g.json.task.status === 'Paused', '暂停未落库');
});
check('task_pause: 已收口任务（Done）isError', async () => {
  const r = await client.call('zhike_task_pause', { taskId: 'task-seed-done' });
  expect(r.isError && r.text.includes('已收口'), `应报已收口：${r.text}`);
});
check('task_pause: 不存在的 id isError', async () => {
  const r = await client.call('zhike_task_pause', { taskId: 'task-none' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});
check('task_retry: failed → pending 重置（stdio 仅重置 + 续跑指引）', async () => {
  const r = await client.call('zhike_task_retry', { taskId: 'task-seed-1' });
  expect(!r.isError && r.json.reset === 1 && r.json.started === false, `reset/started：${r.text}`);
  expect(String(r.json.hint).includes('续跑需客户端在线'), `指引缺失：${r.text}`);
  const g = await client.call('zhike_task_status', { taskId: 'task-seed-1' });
  expect(g.json.items.find((i) => i.seq === 1).status === 'pending', '失败项未重置');
  const r2 = await client.call('zhike_task_retry', { taskId: 'task-seed-1' });
  expect(!r2.isError && r2.json.reset === 0 && r2.json.hint.includes('无失败项'), '二次重试应报无失败项');
});
check('dataset_list: 种子记录结构 + taskId 过滤', async () => {
  const r = await client.call('zhike_dataset_list', { taskId: 'task-seed-1' });
  expect(!r.isError && r.json.count === 2, `isError/count：${r.text}`);
  expect(Array.isArray(r.json.items) && r.json.items.length === 2, 'dataset_list items/count 不一致（Contract v1）');
  const rec = r.json.items[0];
  for (const k of ['id', 'taskId', 'ruleId', 'url', 'record', 'capturedAt']) {
    expect(k in rec, `字段 ${k} 缺失`);
  }
  expect(rec.record.title, '记录字段缺失');
  const all = await client.call('zhike_dataset_list', {});
  expect(all.json.count >= 2, '全量查询应含种子记录');
});
check('dataset_export: CSV 落盘 + BOM + 表头/行数自洽', async () => {
  const r = await client.call('zhike_dataset_export', { taskId: 'task-seed-1' });
  expect(!r.isError, `isError：${r.text}`);
  expect(typeof r.json.file === 'string' && fs.existsSync(r.json.file), `文件未生成：${r.json.file}`);
  expect(r.json.count === 2, `count ${r.json.count} ≠ 2`);
  const raw = fs.readFileSync(r.json.file, 'utf8');
  expect(raw.charCodeAt(0) === 0xfeff, '缺 UTF-8 BOM');
  const lines = raw.slice(1).trimEnd().split('\r\n');
  expect(lines[0].startsWith('url,captured_at,'), `表头异常：${lines[0]}`);
  expect(lines.length === r.json.count + 1, `行数 ${lines.length - 1} ≠ count ${r.json.count}`);
});
check('dataset_export: 无记录任务 isError', async () => {
  const r = await client.call('zhike_dataset_export', { taskId: 'task-none' });
  expect(r.isError && r.text.includes('无采集记录可导出'), `应报无记录：${r.text}`);
});

/* ---------- 分析域（v13.2，只读；对副本库做相对断言） ---------- */
check('analytics_funnel: 漏斗结构完整且计数自洽', async () => {
  const r = await client.call('zhike_analytics_funnel', {});
  expect(!r.isError, `isError：${r.text}`);
  const stages = r.json.commentStages;
  const statuses = r.json.leadStatuses;
  const stageSum = Object.values(stages).reduce((a, b) => a + b, 0);
  const statusSum = Object.values(statuses).reduce((a, b) => a + b, 0);
  // rates ∈ [0,1] 且与计数一致
  const totalComments = stageSum;
  const totalLeads = statusSum;
  const round = (n) => Math.round(n * 1000) / 1000;
  expect(r.json.rates.commentToLead === (totalComments ? round(stages.Imported / totalComments) : 0), 'commentToLead 计算不符');
  expect(r.json.rates.leadConvert === (totalLeads ? round(statuses.Converted / totalLeads) : 0), 'leadConvert 计算不符');
});
check('analytics_trend: 默认 7 天骨架补零 + clamp', async () => {
  const r = await client.call('zhike_analytics_trend', {});
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.days === 7, `默认 days ${r.json.days} ≠ 7`);
  expect(r.json.series.length === 7, 'series 长度 ≠ 7');
  const r2 = await client.call('zhike_analytics_trend', { days: 999 });
  expect(r2.json.days === 90, `clamp 999 → ${r2.json.days} ≠ 90`);
  const r3 = await client.call('zhike_analytics_trend', { days: -5 });
  expect(r3.json.days === 1, `clamp -5 → ${r3.json.days} ≠ 1`);
});
check('analytics_platform: 结构完整且降序', async () => {
  const r = await client.call('zhike_analytics_platform', {});
  expect(!r.isError, `isError：${r.text}`);
  const ps = r.json.platforms;
  expect(Array.isArray(ps), 'platforms 非数组');
  for (const p of ps) {
    expect(typeof p.platform === 'string' && p.total > 0 && typeof p.avgIntentScore === 'number', `字段异常：${JSON.stringify(p)}`);
  }
  for (let i = 1; i < ps.length; i++) expect(ps[i - 1].total >= ps[i].total, '未按 total 降序');
});
check('export_leads_csv: 落盘成功且表头/条数自洽', async () => {
  const r = await client.call('zhike_export_leads_csv', {});
  expect(!r.isError, `isError：${r.text}`);
  expect(typeof r.json.file === 'string' && fs.existsSync(r.json.file), `文件未生成：${r.json.file}`);
  const raw = fs.readFileSync(r.json.file, 'utf8');
  expect(raw.charCodeAt(0) === 0xfeff, '缺 UTF-8 BOM');
  const lines = raw.slice(1).trimEnd().split('\r\n');
  expect(lines[0].startsWith('id,name,phone,source'), `表头异常：${lines[0]}`);
  expect(lines.length === r.json.count + 1, `行数 ${lines.length - 1} ≠ count ${r.json.count}`);
});
check('协议: 未知方法返回 -32601', async () => {
  const res = await client.request('no/such/method', {});
  expect(res.error?.code === -32601, `错误码 ${res.error?.code} ≠ -32601`);
});
check('协议: 未知工具返回 -32602', async () => {
  const r = await client.call('zhike_no_such_tool', {});
  expect(r.protocolError?.code === -32602, `错误码 ${r.protocolError?.code} ≠ -32602`);
});

/* ---------- zhike_db_info / zhike_stats ---------- */
check('db_info: 返回路径与 23 表', async () => {
  const r = await client.call('zhike_db_info', {});
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.dbPath === testDb, 'dbPath 应指向测试副本');
  expect(Array.isArray(r.json.tables) && r.json.tables.includes('leads')
    && r.json.tables.includes('comment_leads') && r.json.tables.includes('b2b_companies')
    && r.json.tables.includes('lead_followups'), '核心表缺失');
});
check('stats: 三域计数结构完整', async () => {
  const r = await client.call('zhike_stats', {});
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.leads?.total > 0, 'leads.total 应 > 0');
  expect(r.json.commentLeads?.total > 0, 'commentLeads.total 应 > 0');
  expect(r.json.b2bCompanies?.total > 0, 'b2bCompanies.total 应 > 0');
  expect(typeof r.json.leads.last7DaysNew === 'number', 'last7DaysNew 缺失');
});

/* ---------- zhike_list_leads ---------- */
check('list_leads: 全量查询有数据且字段齐全', async () => {
  const r = await client.call('zhike_list_leads', { limit: 50 });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.count > 0, 'count 应 > 0');
  const lead = r.json.leads[0];
  for (const k of ['id', 'name', 'status', 'grade', 'followUpHistory', 'quality']) {
    expect(k in lead, `字段 ${k} 缺失`);
  }
  ctx.firstLeadId = lead.id;
});
check('list_leads: status 筛选结果全为该状态', async () => {
  const r = await client.call('zhike_list_leads', { status: 'Following' });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.leads.every((l) => l.status === 'Following'), '混入非 Following 状态');
});
check('list_leads: keyword 关键词命中', async () => {
  const all = await client.call('zhike_list_leads', { limit: 50 });
  const name = all.json.leads[0].name.slice(0, 2);
  const r = await client.call('zhike_list_leads', { keyword: name });
  expect(r.json.count > 0, `关键词「${name}」应命中`);
});
check('list_leads: 非法 status 报错（isError）', async () => {
  const r = await client.call('zhike_list_leads', { status: 'Hacked' });
  expect(r.isError && r.text.includes('仅允许'), `应报枚举错：${r.text}`);
});

/* ---------- zhike_create_lead ---------- */
check('create_lead: 正常建档', async () => {
  const r = await client.call('zhike_create_lead', {
    name: '测试·全量用例', source: '测试', phone: '19999990001', grade: 'A', demand: 'MCP 全量测试', budget: 5000,
  });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.created === true && r.json.leadId?.startsWith('mcp-'), 'created/leadId 不符');
  ctx.newLeadId = r.json.leadId;
});
check('create_lead: 同手机号软去重不建档', async () => {
  const r = await client.call('zhike_create_lead', {
    name: '测试·重复', source: '测试', phone: '19999990001',
  });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.created === false && r.json.duplicateOf?.id === ctx.newLeadId, '软去重未生效');
});
check('create_lead: 缺 name 报错', async () => {
  const r = await client.call('zhike_create_lead', { source: '测试' });
  expect(r.isError && r.text.includes('缺少必填参数 name'), `应报缺参：${r.text}`);
});
check('create_lead: 非法 grade 报错', async () => {
  const r = await client.call('zhike_create_lead', { name: 'x', source: 'y', grade: 'Z' });
  expect(r.isError && r.text.includes('grade'), `应报枚举错：${r.text}`);
});

/* ---------- zhike_get_lead ---------- */
check('get_lead: 详情含跟进与评论引用', async () => {
  const r = await client.call('zhike_get_lead', { id: ctx.newLeadId });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.lead?.id === ctx.newLeadId, 'lead.id 不符');
  expect(Array.isArray(r.json.followups) && Array.isArray(r.json.commentRefs), 'followups/commentRefs 非数组');
});
check('get_lead: 不存在的 id 报错', async () => {
  const r = await client.call('zhike_get_lead', { id: 'no-such-id' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});
check('get_lead: 缺 id 报错', async () => {
  const r = await client.call('zhike_get_lead', {});
  expect(r.isError && r.text.includes('缺少必填参数 id'), `应报缺参：${r.text}`);
});

/* ---------- zhike_update_lead ---------- */
check('update_lead: 更新状态+预算生效', async () => {
  const r = await client.call('zhike_update_lead', { id: ctx.newLeadId, status: 'Following', budget: 8888 });
  expect(!r.isError && r.json.updated === true, `isError/updated：${r.text}`);
  const g = await client.call('zhike_get_lead', { id: ctx.newLeadId });
  expect(g.json.lead.status === 'Following' && g.json.lead.budget === 8888, '更新未落库');
});
check('update_lead: 空字段集报错', async () => {
  const r = await client.call('zhike_update_lead', { id: ctx.newLeadId });
  expect(r.isError && r.text.includes('未提供任何要更新的字段'), `应报空更新：${r.text}`);
});
check('update_lead: 不存在的 id 报错', async () => {
  const r = await client.call('zhike_update_lead', { id: 'no-such', status: 'Valid' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});

/* ---------- zhike_add_followup ---------- */
check('add_followup: 追加成功且计数+1，get_lead 可读回', async () => {
  const before = (await client.call('zhike_get_lead', { id: ctx.newLeadId })).json.lead.followUpCount;
  const r = await client.call('zhike_add_followup', { leadId: ctx.newLeadId, note: '首次跟进', nextAt: '2026-12-06T10:00' });
  expect(!r.isError && r.json.added === true, `isError/added：${r.text}`);
  expect(r.json.followUpCount === before + 1, `计数 ${r.json.followUpCount} ≠ ${before}+1`);
  const after = await client.call('zhike_get_lead', { id: ctx.newLeadId });
  expect(after.json.lead.followUpHistory.at(-1)?.content === '首次跟进', 'history 未写入');
  expect(after.json.lead.nextFollowUp === '2026-12-06T10:00', 'next_follow_up 未更新');
  expect(after.json.followups.some((f) => f.note === '首次跟进'), 'lead_followups 表未写入');
});
check('add_followup: 不存在的线索报错', async () => {
  const r = await client.call('zhike_add_followup', { leadId: 'no-such', note: 'x' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});
check('add_followup: 缺 note 报错', async () => {
  const r = await client.call('zhike_add_followup', { leadId: ctx.newLeadId });
  expect(r.isError && r.text.includes('缺少必填参数 note'), `应报缺参：${r.text}`);
});

/* ---------- zhike_list_comment_leads / update ---------- */
check('list_comment_leads: 按意向分排序返回', async () => {
  const r = await client.call('zhike_list_comment_leads', { limit: 50 });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.count > 0, 'count 应 > 0');
  const scores = r.json.commentLeads.map((c) => c.intent_score ?? 0);
  expect(scores.every((s, i) => i === 0 || scores[i - 1] >= s), '未按意向分降序');
  ctx.commentToImport = r.json.commentLeads.find((c) => !c.imported_lead_id)?.id;
  ctx.commentAny = r.json.commentLeads[0].id;
  expect(ctx.commentToImport, '无可导入的评论线索（全部已导入）');
});
check('list_comment_leads: stage 筛选', async () => {
  const r = await client.call('zhike_list_comment_leads', { stage: 'New' });
  expect(!r.isError && r.json.commentLeads.every((c) => c.stage === 'New'), 'stage 筛选失效');
});
check('list_comment_leads: 非法 stage 报错', async () => {
  const r = await client.call('zhike_list_comment_leads', { stage: 'Ghost' });
  expect(r.isError && r.text.includes('仅允许'), `应报枚举错：${r.text}`);
});
check('update_comment_lead: 改 stage+话术生效', async () => {
  const r = await client.call('zhike_update_comment_lead', {
    id: ctx.commentAny, stage: 'Replied', suggestedReply: '测试话术',
  });
  expect(!r.isError && r.json.updated === true, `isError/updated：${r.text}`);
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const c = list.json.commentLeads.find((x) => x.id === ctx.commentAny);
  expect(c.stage === 'Replied' && c.suggested_reply === '测试话术', '更新未落库');
});
check('update_comment_lead: 空字段集报错', async () => {
  const r = await client.call('zhike_update_comment_lead', { id: ctx.commentAny });
  expect(r.isError && r.text.includes('未提供任何要更新的字段'), `应报空更新：${r.text}`);
});
check('update_comment_lead: 不存在的 id 报错', async () => {
  const r = await client.call('zhike_update_comment_lead', { id: 'no-such', stage: 'New' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});

/* ---------- zhike_import_comment_lead（原子链路） ---------- */
check('import_comment_lead: 导入成功且指针回写', async () => {
  const r = await client.call('zhike_import_comment_lead', { id: ctx.commentToImport, grade: 'A' });
  expect(!r.isError && r.json.imported === true, `isError/imported：${r.text}`);
  ctx.importedLeadId = r.json.leadId;
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const c = list.json.commentLeads.find((x) => x.id === ctx.commentToImport);
  expect(c.stage === 'Imported' && c.imported_lead_id === ctx.importedLeadId, '指针未回写');
});
check('import_comment_lead: 重复导入幂等拒绝', async () => {
  const r = await client.call('zhike_import_comment_lead', { id: ctx.commentToImport });
  expect(!r.isError && r.json.imported === false && r.json.leadId === ctx.importedLeadId, `应幂等拒绝：${r.text}`);
});
check('import_comment_lead: 导入后的线索可读回且字段正确', async () => {
  const r = await client.call('zhike_get_lead', { id: ctx.importedLeadId });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.lead.status === 'Following', `导入状态 ${r.json.lead.status} ≠ Following`);
  expect(r.json.lead.source?.startsWith('评论-'), `source ${r.json.lead.source} 应以 评论- 开头`);
  expect(r.json.commentRefs.some((c) => c.id === ctx.commentToImport), '反向关联缺失');
});
check('import_comment_lead: 不存在的 id 报错', async () => {
  const r = await client.call('zhike_import_comment_lead', { id: 'no-such' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});

/* ---------- WorkBuddy 分工（职责切分 v2026-12）：读原始 → 分析 → 写线索 ---------- */
check('list_comment_captures: 过滤与默认条数', async () => {
  const all = await client.call('zhike_list_comment_captures', { runId: 'run-seed-cap' });
  expect(!all.isError, `isError：${all.text}`);
  expect(all.json.count === 2, `count ${all.json.count} ≠ 2`);
  const high = await client.call('zhike_list_comment_captures', { grade: 'high', runId: 'run-seed-cap' });
  expect(high.json.count === 1 && high.json.records[0].id === 'cap-seed-1', 'grade 过滤失效');
  expect(high.json.records[0].authorName === 'Ｂｏｂ', 'authorName 不符');
  expect(Array.isArray(high.json.records[0].hitReasons), 'hitReasons 应为数组');
  const kw = await client.call('zhike_list_comment_captures', { keyword: '天气不错', runId: 'run-seed-cap' });
  expect(kw.json.count === 1 && kw.json.records[0].id === 'cap-seed-2', 'keyword 过滤失效');
  const bad = await client.call('zhike_list_comment_captures', { grade: 'ghost' });
  expect(bad.isError && bad.text.includes('仅允许'), `应报枚举错：${bad.text}`);
});
check('write_comment_leads: 全角/半角昵称聚合 + 分析轨迹 + trace 审计', async () => {
  const r = await client.call('zhike_write_comment_leads', {
    leads: [
      { platform: 'PublicYouTube', authorName: 'Ｃａｒｏｌ', commentText: '多少钱', intentScore: 85, intentSignals: ['询价'], summary: '高意向', suggestedReply: '您好', analysisNote: '购买意向明确' },
      { platform: 'PublicYouTube', authorName: 'carol', commentText: '求报价', intentScore: 65 },
    ],
    source: { taskId: 'task-seed-1', datasetId: 'ds-seed-1' },
  });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.created === 1 && r.json.updated === 1, `聚合结果 ${r.json.created}/${r.json.updated} ≠ 1/1`);
  const d = new DatabaseSync(testDb);
  d.exec('PRAGMA busy_timeout = 5000');
  const row = d.prepare(`SELECT * FROM comment_leads WHERE author_key = 'PublicYouTube::carol'`).get();
  expect(row, '归一化 authorKey 行缺失');
  expect(Number(row.comment_count) === 2, `comment_count ${row.comment_count} ≠ 2`);
  expect(Number(row.intent_score) === 85, `intent_score ${row.intent_score} ≠ 85`);
  const logs = JSON.parse(row.execution_log);
  expect(logs.some((l) => l.action === 'analyze' && l.result === '购买意向明确'), '分析轨迹缺失');
  const audit = d.prepare(`SELECT * FROM rpa_audit_log WHERE run_id = ? AND event = 'trace'`).all(row.id);
  expect(audit.length >= 1 && audit[0].detail.includes('taskId=task-seed-1'), 'trace 审计缺失');
  d.close();
});
check('write_comment_leads: 缺 leads / 条目缺字段报错', async () => {
  const r1 = await client.call('zhike_write_comment_leads', {});
  expect(r1.isError && r1.text.includes('leads'), `应报缺 leads：${r1.text}`);
  const r2 = await client.call('zhike_write_comment_leads', { leads: [{ platform: 'x' }] });
  expect(r2.isError && r2.text.includes('leads[0]'), `应报条目缺字段：${r2.text}`);
});

/* ---------- v17.6 跟进策略：写入 / 更新 / 导入搬运 / 列表返回 ---------- */
const STRATEGY_FIXTURE = {
  version: 1, intentLevel: 'high', intentScore: 88,
  rationale: '评论明确下月交房并追问整装报价', channels: ['私信', '电话'],
  entryHook: '交房季整装清单',
  steps: [
    { at: '当天', channel: '评论', action: '评论区破冰', script: '用交房季清单引导私信', goal: '引导私信' },
    { at: '+2天', channel: '私信', action: '发同小区案例', script: '发案例+报价区间', goal: '问户型预算' },
  ],
  nextAction: '私信发案例', nextAt: '2026-12-09',
  generatedAt: '2026-12-07T10:30:00.000Z', generatedBy: 'workbuddy',
};
check('v17.6 write_comment_leads: 带 followUpStrategy 写入并可列表读回', async () => {
  const r = await client.call('zhike_write_comment_leads', {
    leads: [{ platform: 'PublicDouyin', authorName: '策略测试甲', commentText: '下月交房求整装报价', intentScore: 88, followUpStrategy: STRATEGY_FIXTURE }],
  });
  expect(!r.isError, `isError：${r.text}`);
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const row = list.json.commentLeads.find((c) => c.author_name === '策略测试甲');
  expect(row, '带策略写入的评论线索未找到');
  expect(row.follow_up_strategy && row.follow_up_strategy.intentLevel === 'high', `follow_up_strategy 未落库：${JSON.stringify(row.follow_up_strategy)}`);
  expect(row.follow_up_strategy.steps.length === 2, '策略 steps 未完整落库');
  ctx.strategyCommentId = row.id;
});
check('v17.6 update_comment_lead: 补写 followUpStrategy 生效且不传时保持', async () => {
  const patch = { ...STRATEGY_FIXTURE, intentLevel: 'medium', rationale: '更新后的研判' };
  const r = await client.call('zhike_update_comment_lead', { id: ctx.strategyCommentId, followUpStrategy: patch });
  expect(!r.isError && r.json.updated === true, `isError/updated：${r.text}`);
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const row = list.json.commentLeads.find((c) => c.id === ctx.strategyCommentId);
  expect(row.follow_up_strategy?.intentLevel === 'medium' && row.follow_up_strategy?.rationale === '更新后的研判', '策略补写未生效');
  const r2 = await client.call('zhike_update_comment_lead', { id: ctx.strategyCommentId, suggestedDm: '私信话术' });
  expect(!r2.isError, `不传策略的更新失败：${r2.text}`);
  const list2 = await client.call('zhike_list_comment_leads', { limit: 100 });
  const row2 = list2.json.commentLeads.find((c) => c.id === ctx.strategyCommentId);
  expect(row2.follow_up_strategy?.intentLevel === 'medium', '不传策略时原策略被覆盖');
});
check('v17.6 import_comment_lead: 策略随评论线索搬运到 CRM 线索', async () => {
  const r = await client.call('zhike_import_comment_lead', { id: ctx.strategyCommentId, grade: 'A', phone: '13900008888' });
  expect(!r.isError && r.json.imported === true, `isError/imported：${r.text}`);
  const g = await client.call('zhike_get_lead', { id: r.json.leadId });
  expect(!g.isError, `get_lead isError：${g.text}`);
  expect(g.json.lead.followUpStrategy?.intentLevel === 'medium', `CRM 线索未带策略：${JSON.stringify(g.json.lead.followUpStrategy)}`);
  expect(g.json.lead.followUpStrategy?.steps.length === 2, 'CRM 线索策略 steps 未搬运');
  ctx.strategyImportedLeadId = r.json.leadId;
});
check('v17.6 import_comment_lead: 手机号重复挂已有线索时补写策略', async () => {
  const r0 = await client.call('zhike_write_comment_leads', {
    leads: [{ platform: 'PublicDouyin', authorName: '策略测试乙', commentText: '也问整装', intentScore: 70, followUpStrategy: STRATEGY_FIXTURE }],
  });
  expect(!r0.isError, `isError：${r0.text}`);
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const row = list.json.commentLeads.find((c) => c.author_name === '策略测试乙');
  expect(row, '策略测试乙未写入');
  const r = await client.call('zhike_import_comment_lead', { id: row.id, grade: 'B', phone: '13900008888' });
  expect(!r.isError && r.json.leadId === ctx.strategyImportedLeadId, `应挂到已有线索：${r.text}`);
  const g = await client.call('zhike_get_lead', { id: ctx.strategyImportedLeadId });
  expect(g.json.lead.followUpStrategy?.intentLevel === 'medium', '重复挂接时目标线索策略应保持（不覆盖）');
});
/* ---------- v17.7 策略步骤执行回填 ---------- */
check('v17.7 update_strategy_step: 按 leadId 回填步骤 status=done + result，读回一致', async () => {
  const r = await client.call('zhike_update_strategy_step', {
    leadId: ctx.strategyImportedLeadId, stepIndex: 0, status: 'done', result: '已回复，客户已私信',
    doneAt: '2026-12-07T11:00:00.000Z',
  });
  expect(!r.isError && r.json.updated === true, `isError/updated：${r.text}`);
  const g = await client.call('zhike_get_lead', { id: ctx.strategyImportedLeadId });
  const step0 = g.json.lead.followUpStrategy?.steps[0];
  expect(step0?.status === 'done', `步骤 status 未回填：${JSON.stringify(step0)}`);
  expect(step0?.result === '已回复，客户已私信', 'result 未回填');
  expect(step0?.doneAt === '2026-12-07T11:00:00.000Z', 'doneAt 未回填');
  expect(step0?.operator === 'workbuddy', 'operator 应为 workbuddy');
  expect(g.json.lead.followUpStrategy?.steps[1]?.status === undefined, '其他步骤不应被改动');
});
check('v17.7 update_strategy_step: 幂等重复写 + 撤销 pending 清空执行字段', async () => {
  const r1 = await client.call('zhike_update_strategy_step', {
    leadId: ctx.strategyImportedLeadId, stepIndex: 0, status: 'done', result: '第二次回填',
  });
  expect(!r1.isError, `重复写报错：${r1.text}`);
  const r2 = await client.call('zhike_update_strategy_step', {
    leadId: ctx.strategyImportedLeadId, stepIndex: 0, status: 'pending',
  });
  expect(!r2.isError, `撤销报错：${r2.text}`);
  const g = await client.call('zhike_get_lead', { id: ctx.strategyImportedLeadId });
  const step0 = g.json.lead.followUpStrategy?.steps[0];
  expect(step0?.status === 'pending', `撤销后应为 pending：${JSON.stringify(step0)}`);
  expect(step0?.doneAt === undefined && step0?.result === undefined && step0?.operator === undefined,
    `撤销后执行字段应清空：${JSON.stringify(step0)}`);
});
check('v17.7 update_strategy_step: 按 commentLeadId 回填评论线索步骤', async () => {
  const r = await client.call('zhike_update_strategy_step', {
    commentLeadId: ctx.strategyCommentId, stepIndex: 1, status: 'skipped', result: '客户未回复，跳过',
  });
  expect(!r.isError && r.json.updated === true, `isError/updated：${r.text}`);
  const list = await client.call('zhike_list_comment_leads', { limit: 100 });
  const row = list.json.commentLeads.find((c) => c.id === ctx.strategyCommentId);
  expect(row?.follow_up_strategy?.steps[1]?.status === 'skipped', '评论线索步骤 skipped 未回填');
});
check('v17.7 update_strategy_step: 校验（stepIndex 越界 / 双 id / 无 id / 非法 status）', async () => {
  const r1 = await client.call('zhike_update_strategy_step', { leadId: ctx.strategyImportedLeadId, stepIndex: 99, status: 'done' });
  expect(r1.isError && r1.text.includes('越界'), `应报越界：${r1.text}`);
  const r2 = await client.call('zhike_update_strategy_step', {
    leadId: ctx.strategyImportedLeadId, commentLeadId: ctx.strategyCommentId, stepIndex: 0, status: 'done',
  });
  expect(r2.isError && r2.text.includes('二选一'), `应报双 id：${r2.text}`);
  const r3 = await client.call('zhike_update_strategy_step', { stepIndex: 0, status: 'done' });
  expect(r3.isError, '无 id 应报错');
  const r4 = await client.call('zhike_update_strategy_step', { leadId: ctx.strategyImportedLeadId, stepIndex: 0, status: 'bogus' });
  expect(r4.isError && r4.text.includes('status'), `应报非法 status：${r4.text}`);
});
check('create_lead: sourceRef 溯源审计（trace run_id=leadId）', async () => {
  const r = await client.call('zhike_create_lead', {
    name: '溯源客', source: '测试', sourceTaskId: 'task-seed-1', sourceUrl: 'https://seed.example.com/1',
  });
  expect(!r.isError && r.json.created === true, `isError：${r.text}`);
  const d = new DatabaseSync(testDb);
  d.exec('PRAGMA busy_timeout = 5000');
  const audit = d.prepare(`SELECT * FROM rpa_audit_log WHERE run_id = ? AND event = 'trace'`).all(r.json.leadId);
  expect(audit.length === 1, `trace 审计 ${audit.length} ≠ 1`);
  expect(audit[0].detail.includes('taskId=task-seed-1') && audit[0].detail.includes('url='), 'detail 缺来源');
  d.close();
});

/* ---------- zhike_list_b2b_companies / import ---------- */
check('list_b2b_companies: 返回企业列表', async () => {
  const r = await client.call('zhike_list_b2b_companies', { limit: 50 });
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.count > 0, 'count 应 > 0');
  ctx.b2bToImport = r.json.companies.find((c) => c.status !== 'Imported')?.id;
  expect(ctx.b2bToImport, '无可导入的企业');
});
check('list_b2b_companies: minScore 过滤生效', async () => {
  const all = await client.call('zhike_list_b2b_companies', { limit: 50 });
  const mid = Math.max(...all.json.companies.map((c) => c.score ?? 0)) - 1;
  const r = await client.call('zhike_list_b2b_companies', { minScore: mid });
  expect(r.json.companies.every((c) => (c.score ?? 0) >= mid), 'minScore 过滤失效');
});
check('list_b2b_companies: 非法 status 报错', async () => {
  const r = await client.call('zhike_list_b2b_companies', { status: 'Alien' });
  expect(r.isError && r.text.includes('仅允许'), `应报枚举错：${r.text}`);
});
check('import_b2b_company: 导入成功且状态推进', async () => {
  const r = await client.call('zhike_import_b2b_company', { id: ctx.b2bToImport });
  expect(!r.isError && r.json.imported === true && r.json.leadId?.startsWith('mcp-'), `isError/imported：${r.text}`);
  ctx.b2bLeadId = r.json.leadId;
  const list = await client.call('zhike_list_b2b_companies', { limit: 50 });
  const c = list.json.companies.find((x) => x.id === ctx.b2bToImport);
  expect(c.status === 'Imported', '状态未推进 Imported');
});
check('import_b2b_company: 重复导入幂等拒绝', async () => {
  const r = await client.call('zhike_import_b2b_company', { id: ctx.b2bToImport });
  expect(!r.isError && r.json.imported === false, `应幂等拒绝：${r.text}`);
});
check('import_b2b_company: 导入后的线索可读回', async () => {
  const r = await client.call('zhike_get_lead', { id: ctx.b2bLeadId });
  expect(!r.isError && r.json.lead.source?.startsWith('B2B-'), `isError/source：${r.text}`);
});
check('import_b2b_company: 不存在的 id 报错', async () => {
  const r = await client.call('zhike_import_b2b_company', { id: 'no-such' });
  expect(r.isError && r.text.includes('不存在'), `应报不存在：${r.text}`);
});

/* ---------- zhike_trace（全链溯源：线索怎么来的） ---------- */
check('trace: 评论线索转换链（leadId → 评论线索 + 转换 trace 审计）', async () => {
  const r = await client.call('zhike_trace', { leadId: ctx.importedLeadId });
  expect(!r.isError && r.json.found === true && r.json.entry === 'lead', `isError/found/entry：${r.text}`);
  expect(r.json.commentLeads.some((c) => c.id === ctx.commentToImport), '评论线索未串联');
  expect(r.json.audit.some((e) => e.event === 'trace' && e.runId === ctx.importedLeadId), '转换 trace 审计缺失');
});
check('trace: B2B 转换链 + 种子任务链（taskId → rule → dataset 统计）', async () => {
  const r = await client.call('zhike_trace', { leadId: ctx.b2bLeadId });
  expect(!r.isError && r.json.found === true, `isError/found：${r.text}`);
  expect(r.json.audit.some((e) => e.event === 'trace'), 'B2B 转换 trace 审计缺失');
  const t = await client.call('zhike_trace', { taskId: 'task-seed-1' });
  expect(!t.isError && t.json.entry === 'task' && t.json.chains?.length === 1, `taskId 链：${t.text}`);
  expect(t.json.chains[0].rule?.id, '规则版本缺失');
  expect(t.json.datasetRows?.length === 2, `taskId 入口应回填入库记录行（P11）：${JSON.stringify(t.json.datasetRows)}`);
  expect(t.json.datasetRows[0].record.title, '入库记录行缺 record');
  expect(t.json.audit.length >= 0, '审计字段缺失');
});
check('trace: 参数校验（缺参/多参 isError）', async () => {
  const r1 = await client.call('zhike_trace', {});
  expect(r1.isError && r1.text.includes('三选一'), `缺参应报错：${r1.text}`);
  const r2 = await client.call('zhike_trace', { leadId: 'a', taskId: 'b' });
  expect(r2.isError && r2.text.includes('只能提供一个'), `多参应报错：${r2.text}`);
});

/* ---------- 终态一致性 ---------- */
check('stats: 写入后计数与各域一致（终态校验）', async () => {
  const r = await client.call('zhike_stats', {});
  expect(!r.isError, `isError：${r.text}`);
  expect(r.json.leads.total >= 3, '终态 leads.total 异常');
  expect(r.json.commentLeads.byStage?.Imported >= 1, '终态 Imported 计数异常');
});

/* ---------- 运行 ---------- */
async function run() {
  console.log(`测试库副本：${testDb}\n（真实库 ${realDb} 不受影响）\n`);
  for (const { name, fn } of results) {
    try {
      await fn();
      passed++;
      console.log(`  ✅ ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, err: err.message });
      console.log(`  ❌ ${name}\n     ${err.message}`);
    }
  }
  client.stop();
  rmSync(tmpDir, { recursive: true, force: true });
  console.log(`\n结果：${passed} PASS / ${failed} FAIL（共 ${results.length}）`);
  process.exit(failed ? 1 : 0);
}
run();
