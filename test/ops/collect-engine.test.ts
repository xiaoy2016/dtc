/**
 * 采集任务引擎单测（B2）—— 真库 + DI 假桥（产品零 mock）
 *
 * 被测：client/services/collect/engine.ts（任务编排纯逻辑）+ collect/db.ts（真 SQLite + 真 v14 迁移）。
 * 假桥 = 实现 CollectDeps.command 端口的内存浏览器（开页/翻页/提取/关页全可编程），锁语义：
 *   - 任务全链：createTask → runTask → 条目 ok → dataset 落库 → 任务 Done（审计留痕）
 *   - 内容去重：dedup_key 冲突忽略（跨页/跨任务幂等）
 *   - 翻页上限：maxClicks / maxItems / 末页收口
 *   - 失败重试：自动重试一次（attempts 累计 <3）；retryTask 断点重跑
 *   - 暂停/断点续采：pauseTask 置 Paused → runTask 每轮检查收口 → 续跑只跑 pending 项
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../../client/services/db/connection';
// 迁移注册链：v9/v10（comment-rpa/db，rpa_audit_log 等）、v13（bridge）、v14（collect）在域模块加载时注册
import '../../client/services/comment-rpa/db';
import type { CollectDeps } from '../../client/services/collect/engine';
import {
  createTask,
  ensureTask,
  pauseTask,
  retryTask,
  runTask,
  saveValidatedRule,
} from '../../client/services/collect/engine';
import { collectStore } from '../../client/services/collect/db';
import { datasetExport } from '../../client/services/collect/facade';

/* ------------------------------ 假桥（DI 假实现：内存浏览器） ------------------------------ */

type FakeRecord = Record<string, unknown>;
interface FakePage { records: FakeRecord[]; nextFound: boolean }

function makeFakeBridge(opts: {
  pagesByUrl: Record<string, FakePage[]>;
  /** url → open_url 计划连续失败次数（重试语义） */
  openFailures?: Record<string, number>;
  /** url → extract_page 前等待的门（暂停收口时序控制） */
  extractGateByUrl?: Record<string, Promise<void>>;
}) {
  const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
  const openFailCounts: Record<string, number> = {};
  const tabUrl = new Map<number, string>();
  const pageIdx = new Map<number, number>();
  const closedTabs: number[] = [];
  let tabSeq = 1;

  const command = async (action: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    calls.push({ action, params });
    switch (action) {
      case 'open_url': {
        const url = String(params.url);
        if ((openFailCounts[url] ?? 0) < (opts.openFailures?.[url] ?? 0)) {
          openFailCounts[url] = (openFailCounts[url] ?? 0) + 1;
          throw new Error(`假桥计划失败：open_url ${url}`);
        }
        const tabId = tabSeq++;
        tabUrl.set(tabId, url);
        pageIdx.set(tabId, 0);
        return { tabId };
      }
      case 'extract_page': {
        const tabId = Number(params.tabId);
        const url = tabUrl.get(tabId)!;
        const gate = opts.extractGateByUrl?.[url];
        if (gate) await gate;
        const pages = opts.pagesByUrl[url] ?? [{ records: [], nextFound: false }];
        const idx = Math.min(pageIdx.get(tabId) ?? 0, pages.length - 1);
        const page = pages[idx];
        return { records: page.records.map((r) => ({ ...r })), nextSelectorFound: page.nextFound, pageUrl: url };
      }
      case 'click_next': {
        const tabId = Number(params.tabId);
        pageIdx.set(tabId, (pageIdx.get(tabId) ?? 0) + 1);
        return { clicked: true };
      }
      case 'close_tab': {
        closedTabs.push(Number(params.tabId));
        return { closed: true };
      }
      default:
        throw new Error(`未知指令：${action}`);
    }
  };

  const deps = (): CollectDeps => ({
    command,
    audit: { append: () => {} },
    clock: { now: () => new Date().toISOString(), nowMs: () => Date.now() },
  });
  return { command, deps, calls, closedTabs };
}

/** 规则工厂（两字段 + 可选翻页） */
function rule(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rule-engine-test',
    name: '引擎测试规则',
    startUrls: ['https://a.example.com/list'],
    itemSelector: '.item',
    fields: [{ name: 'title', selector: '.t' }, { name: 'price', selector: '.p' }],
    ...over,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 轮询等待条件成立（时序确定性：不用裸 sleep 猜进度） */
async function until(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('until 条件超时');
    await sleep(10);
  }
}

beforeEach(() => {
  // 真库隔离：清采集域业务行（真实 SQL；迁移链不动）
  const d = getDb();
  d.exec(`DELETE FROM dataset; DELETE FROM task_items; DELETE FROM capture_tasks; DELETE FROM capture_rules; DELETE FROM rpa_audit_log;`);
});

describe('任务全链（createTask → runTask → Done）', () => {
  it('单页规则：两 URL 全 ok，记录入库，任务 Done，审计留痕', async () => {
    const pagesByUrl = {
      'https://a.example.com/list': [{ records: [{ title: 'A1', price: '10' }, { title: 'A2', price: '20' }], nextFound: false }],
      'https://b.example.com/list': [{ records: [{ title: 'B1', price: '30' }], nextFound: false }],
    };
    const bridge = makeFakeBridge({ pagesByUrl });

    const created = createTask(rule({ startUrls: ['https://a.example.com/list', 'https://b.example.com/list'] }), undefined, new Date().toISOString());
    expect(created.total).toBe(2);

    const summary = await runTask(created.taskId, bridge.deps());
    expect(summary).toMatchObject({ status: 'Done', total: 2, done: 2, failed: 0, captured: 3 });
    expect(summary.finishedAt).toBeTruthy();

    const task = collectStore.getTask(created.taskId)!;
    expect(task.status).toBe('Done');
    const items = collectStore.listItems(created.taskId);
    expect(items.map((i) => i.status)).toEqual(['ok', 'ok']);
    expect(items.every((i) => i.attempts === 1 && !i.error && i.capturedAt)).toBe(true);
    expect(collectStore.listDataset({ taskId: created.taskId })).toHaveLength(3);

    // 命令往返：open_url → extract_page → close_tab 每 URL 各一次
    const actions = bridge.calls.map((c) => c.action);
    expect(actions.filter((a) => a === 'open_url')).toHaveLength(2);
    expect(actions.filter((a) => a === 'extract_page')).toHaveLength(2);
    expect(actions.filter((a) => a === 'close_tab')).toHaveLength(2);
    // 提取载荷只含页面提取所需字段
    const extract = bridge.calls.find((c) => c.action === 'extract_page')!;
    const payload = extract.params.rule as { itemSelector?: string; fields: Array<{ name: string }> };
    expect(payload.itemSelector).toBe('.item');
    expect(payload.fields.map((f) => f.name)).toEqual(['title', 'price']);
  });

  it('createTask 保存规则版本化（同 id → version+1）+ urls 覆盖 + URL 去重', () => {
    const at = new Date().toISOString();
    const first = createTask(rule(), undefined, at);
    const ruleRow = collectStore.getRule('rule-engine-test')!;
    expect(ruleRow.version).toBe(1);

    const second = createTask(rule(), undefined, at);
    expect(collectStore.getRule('rule-engine-test')!.version).toBe(2);
    expect(second.taskId).not.toBe(first.taskId);

    // urls 覆盖规则 startUrls；重复 URL 去重保序
    const withOverride = createTask(rule({ startUrls: ['https://unused.example.com'] }), ['https://x.example.com/1', 'https://x.example.com/1', 'https://x.example.com/2'], at);
    expect(withOverride.total).toBe(2);
    expect(collectStore.listItems(withOverride.taskId).map((i) => i.url)).toEqual(['https://x.example.com/1', 'https://x.example.com/2']);
  });

  it('saveValidatedRule：独立保存规则供 zhike_rule_set 使用（非法规则抛错不入库）', () => {
    expect(() => saveValidatedRule({ name: 'x', fields: [{ name: 'a', selector: '.a' }] }, new Date().toISOString())).toThrow('startUrls');
    const saved = saveValidatedRule(rule({ id: 'rule-svr' }), new Date().toISOString());
    expect(saved.savedVersion).toBe(1);
    expect(collectStore.getRule('rule-svr')!.name).toBe('引擎测试规则');
  });
});

describe('内容去重（dedup_key 冲突忽略）', () => {
  it('同页内重复记录 → 只入库一条；跨任务同内容 → 零新增', async () => {
    const dup = { title: '同款', price: '9' };
    const pagesByUrl = { 'https://a.example.com/list': [{ records: [dup, { ...dup }, { title: '另款', price: '9' }], nextFound: false }] };
    const bridge = makeFakeBridge({ pagesByUrl });

    const t1 = createTask(rule(), undefined, new Date().toISOString());
    const s1 = await runTask(t1.taskId, bridge.deps());
    expect(s1.captured).toBe(2); // 提取 3 条，去重后新增 2 条
    expect(collectStore.listDataset({ taskId: t1.taskId })).toHaveLength(2); // 去重后 2 条

    // 跨任务同内容：零新增（同内容幂等入库）
    const t2 = createTask(rule(), undefined, new Date().toISOString());
    const s2 = await runTask(t2.taskId, bridge.deps());
    expect(s2.captured).toBe(0);
    expect(collectStore.listDataset({ taskId: t2.taskId })).toHaveLength(0);
    expect(collectStore.listDataset({})).toHaveLength(2);
  });
});

describe('翻页上限（itemSelector 模式，DTC 循环驱动）', () => {
  it('maxClicks 收口：extract 次数 = clicks+1，翻页点击受上限约束', async () => {
    const page = (tag: string): FakePage => ({ records: [{ title: tag }], nextFound: true });
    const bridge = makeFakeBridge({
      pagesByUrl: { 'https://a.example.com/list': [page('p0'), page('p1'), page('p2'), page('p3'), page('p4')] },
    });
    const t = createTask(rule({ pagination: { type: 'next', selector: '.next' }, limits: { maxClicks: 2 } }), undefined, new Date().toISOString());
    const s = await runTask(t.taskId, bridge.deps());
    expect(s.status).toBe('Done');
    expect(bridge.calls.filter((c) => c.action === 'click_next')).toHaveLength(2);
    expect(bridge.calls.filter((c) => c.action === 'extract_page')).toHaveLength(3);
  });

  it('maxItems 收口：条数预算到点即停（提前于 maxClicks）', async () => {
    const bridge = makeFakeBridge({
      pagesByUrl: {
        'https://a.example.com/list': [
          { records: [{ title: '1' }, { title: '2' }, { title: '3' }], nextFound: true },
          { records: [{ title: '4' }, { title: '5' }, { title: '6' }], nextFound: true },
          { records: [{ title: '7' }, { title: '8' }, { title: '9' }], nextFound: true },
        ],
      },
    });
    const t = createTask(rule({ pagination: { type: 'next', selector: '.next' }, limits: { maxItems: 5 } }), undefined, new Date().toISOString());
    await runTask(t.taskId, bridge.deps());
    expect(bridge.calls.filter((c) => c.action === 'click_next')).toHaveLength(1); // 3+3=6 ≥5 → 停
    expect(bridge.calls.filter((c) => c.action === 'extract_page')).toHaveLength(2);
  });

  it('末页收口：nextSelectorFound=false 即停（扩展上报翻页元素不存在）', async () => {
    const bridge = makeFakeBridge({
      pagesByUrl: {
        'https://a.example.com/list': [
          { records: [{ title: '1' }], nextFound: true },
          { records: [{ title: '2' }], nextFound: false },
        ],
      },
    });
    const t = createTask(rule({ pagination: { type: 'next', selector: '.next' } }), undefined, new Date().toISOString());
    await runTask(t.taskId, bridge.deps());
    expect(bridge.calls.filter((c) => c.action === 'click_next')).toHaveLength(1);
    expect(bridge.calls.filter((c) => c.action === 'extract_page')).toHaveLength(2);
  });

  it('scroll 无 selector 翻页：扩展不上报 nextSelectorFound 也持续滚动（maxClicks 预算收口）', async () => {
    const page = (tag: string): FakePage => ({ records: [{ title: tag }], nextFound: false }); // 滚动模式无"末页"信号
    const bridge = makeFakeBridge({
      pagesByUrl: { 'https://a.example.com/list': [page('p0'), page('p1'), page('p2'), page('p3')] },
    });
    const t = createTask(rule({ pagination: { type: 'scroll' }, limits: { maxClicks: 3 } }), undefined, new Date().toISOString());
    const s = await runTask(t.taskId, bridge.deps());
    expect(s.status).toBe('Done');
    expect(bridge.calls.filter((c) => c.action === 'click_next')).toHaveLength(3); // 滚动 3 次
    expect(bridge.calls.filter((c) => c.action === 'extract_page')).toHaveLength(4); // 每屏提取一次
  });
});

describe('失败重试（自动重试一次 + retryTask）', () => {
  it('open_url 失败一次 → 自动重试成功，条目 ok 且 attempts=2', async () => {
    const bridge = makeFakeBridge({
      pagesByUrl: { 'https://a.example.com/list': [{ records: [{ title: 'ok' }], nextFound: false }] },
      openFailures: { 'https://a.example.com/list': 1 },
    });
    const t = createTask(rule(), undefined, new Date().toISOString());
    const s = await runTask(t.taskId, bridge.deps());
    expect(s.status).toBe('Done');
    const item = collectStore.listItems(t.taskId)[0];
    expect(item.status).toBe('ok');
    expect(item.attempts).toBe(2);
    expect(bridge.calls.filter((c) => c.action === 'open_url')).toHaveLength(2);
  });

  it('持续失败 → 条目 failed + 任务 Failed + 审计留痕', async () => {
    const auditEntries: unknown[] = [];
    const bridge = makeFakeBridge({ pagesByUrl: {}, openFailures: { 'https://a.example.com/list': 99 } });
    const deps: CollectDeps = {
      command: bridge.command,
      audit: { append: (e) => auditEntries.push(e) },
      clock: { now: () => new Date().toISOString(), nowMs: () => Date.now() },
    };
    const t = createTask(rule(), undefined, new Date().toISOString());
    const s = await runTask(t.taskId, deps);
    expect(s.status).toBe('Failed');
    const item = collectStore.listItems(t.taskId)[0];
    expect(item.status).toBe('failed');
    expect(item.attempts).toBe(2); // 自动重试一次（1→2）
    expect(item.error).toContain('假桥计划失败');
    expect(auditEntries.some((e) => String((e as { detail: string }).detail).includes('条目失败'))).toBe(true);
    expect(auditEntries.every((e) => (e as { event: string }).event === 'collect-task')).toBe(true);
  });

  it('retryTask：failed → pending 重置后续跑成功（断点重跑同一任务）', async () => {
    const alwaysFail = makeFakeBridge({ pagesByUrl: {}, openFailures: { 'https://a.example.com/list': 99 } });
    const t = createTask(rule(), undefined, new Date().toISOString());
    await runTask(t.taskId, alwaysFail.deps());
    expect(collectStore.getTask(t.taskId)!.status).toBe('Failed');

    // 恢复：重建一座好桥（模拟扩展恢复连接）
    const good = makeFakeBridge({ pagesByUrl: { 'https://a.example.com/list': [{ records: [{ title: '好了' }], nextFound: false }] } });
    const r = await retryTask(t.taskId, good.deps());
    expect(r).toMatchObject({ reset: 1, started: true });
    expect(collectStore.getTask(t.taskId)!.status).toBe('Done');
    expect(collectStore.listItems(t.taskId)[0]).toMatchObject({ status: 'ok' });
    expect(collectStore.listDataset({ taskId: t.taskId })).toHaveLength(1);
  });

  it('retryTask：无失败项 → 不触发运行（可读 note）', async () => {
    const bridge = makeFakeBridge({ pagesByUrl: { 'https://a.example.com/list': [{ records: [], nextFound: false }] } });
    const t = createTask(rule(), undefined, new Date().toISOString());
    await runTask(t.taskId, bridge.deps());
    const r = await retryTask(t.taskId, bridge.deps());
    expect(r).toEqual({ reset: 0, started: false, note: '无失败项可重试' });
  });

  it('runTask 双触发互斥：同任务执行中再次 runTask 抛可读错误', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bridge = makeFakeBridge({
      pagesByUrl: { 'https://a.example.com/list': [{ records: [{ title: 'x' }], nextFound: false }] },
      extractGateByUrl: { 'https://a.example.com/list': gate },
    });
    const t = createTask(rule(), undefined, new Date().toISOString());
    const running = runTask(t.taskId, bridge.deps());
    await until(() => bridge.calls.filter((c) => c.action === 'extract_page').length >= 1); // 首次 runTask 已进入在途提取
    await expect(runTask(t.taskId, bridge.deps())).rejects.toThrow('已在执行中');
    release();
    await running;
  });
});

describe('暂停与断点续采', () => {
  it('pauseTask 中途暂停：在途条目收口，剩余 pending 保持；续跑只跑 pending → Done', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bridge = makeFakeBridge({
      pagesByUrl: {
        'https://u1.example.com/list': [{ records: [{ title: 'u1' }], nextFound: false }],
        'https://u2.example.com/list': [{ records: [{ title: 'u2' }], nextFound: false }],
        'https://u3.example.com/list': [{ records: [{ title: 'u3' }], nextFound: false }],
      },
      extractGateByUrl: { 'https://u2.example.com/list': gate },
    });
    const t = createTask(rule({ startUrls: ['https://u1.example.com/list', 'https://u2.example.com/list', 'https://u3.example.com/list'] }), undefined, new Date().toISOString());

    const running = runTask(t.taskId, bridge.deps());
    // 等 u1 收口、u2 进入在途提取（extract_page 已调用且被门拦住）
    await until(() => bridge.calls.filter((c) => c.action === 'extract_page').length >= 2);
    pauseTask(t.taskId); // DB 状态即暂停信号（跨进程语义）
    release();
    const paused = await running;

    expect(paused.status).toBe('Paused');
    expect(paused.finishedAt).toBeNull();
    const statuses = collectStore.listItems(t.taskId).map((i) => ({ url: i.url, status: i.status }));
    expect(statuses[0].status).toBe('ok');
    expect(statuses[1].status).toBe('ok'); // 在途条目正常收口
    expect(statuses[2].status).toBe('pending'); // 剩余项保持 pending

    // ensureTask 复用未收口任务（断点续采入口，调度器路径）
    const ensured = ensureTask('rule-engine-test');
    expect(ensured.taskId).toBe(t.taskId);
    expect(ensured.created).toBe(false);

    // 续跑：只跑 pending 项（u1/u2 不再 extract）
    const callsBefore = bridge.calls.filter((c) => c.action === 'extract_page').length;
    const resumed = await runTask(t.taskId, bridge.deps());
    expect(resumed.status).toBe('Done');
    expect(resumed.finishedAt).toBeTruthy();
    const extractCalls = bridge.calls.filter((c) => c.action === 'extract_page').length;
    expect(extractCalls - callsBefore).toBe(1);
    expect(collectStore.listItems(t.taskId).every((i) => i.status === 'ok')).toBe(true);
  });

  it('ensureTask：Done/Failed 任务不复用（建新任务），规则缺失报可读错误', async () => {
    const bridge = makeFakeBridge({ pagesByUrl: { 'https://a.example.com/list': [{ records: [{ title: 'x' }], nextFound: false }] } });
    const t = createTask(rule(), undefined, new Date().toISOString());
    await runTask(t.taskId, bridge.deps());
    const again = ensureTask('rule-engine-test');
    expect(again.created).toBe(true);
    expect(again.taskId).not.toBe(t.taskId);

    expect(() => ensureTask('rule-nope')).toThrow('rule-nope 不存在');
  });
});

describe('datasetExport 导出落盘（facade：默认导出目录 + outPath 路径约束）', () => {
  it('默认落 dbDir/exports；outPath 逃逸导出目录被拒，目录内自定义文件名放行', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const fs = await import('node:fs');
    const bridge = makeFakeBridge({ pagesByUrl: { 'https://a.example.com/list': [{ records: [{ title: '导出', price: '1' }], nextFound: false }] } });
    const t = createTask(rule(), undefined, new Date().toISOString());
    await runTask(t.taskId, bridge.deps());

    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhike-export-'));
    try {
      // 默认路径：dbDir/exports/dataset-<taskId>-<ts>.csv
      const r1 = datasetExport({ taskId: t.taskId, dbDir });
      expect(r1.count).toBe(1);
      expect(path.dirname(r1.file)).toBe(path.join(dbDir, 'exports'));
      expect(fs.readFileSync(r1.file, 'utf8').startsWith('\ufeffurl,captured_at')).toBe(true);

      // 逃逸路径（目录外/穿越）拒绝且不落盘
      expect(() => datasetExport({ taskId: t.taskId, dbDir, outPath: '/tmp/evil.csv' })).toThrow('必须位于导出目录');
      expect(() => datasetExport({ taskId: t.taskId, dbDir, outPath: path.join(dbDir, 'exports', '..', 'escape.csv') })).toThrow('必须位于导出目录');
      expect(fs.existsSync('/tmp/evil.csv')).toBe(false);

      // 导出目录内自定义文件名放行
      const r2 = datasetExport({ taskId: t.taskId, dbDir, outPath: path.join(dbDir, 'exports', 'custom.csv') });
      expect(path.basename(r2.file)).toBe('custom.csv');
    } finally {
      fs.rmSync(dbDir, { recursive: true, force: true });
    }
  });
});
