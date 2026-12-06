/**
 * 调度器单测重写（v16 · B3）—— 真实库 + 注入 collect deps 假桥（产品零 mock）
 *
 * 被测：client/services/scheduler（tick/单飞锁/runNow）+ collect facade.schedulerCollect（DI 注入假桥）。
 * 锁语义：
 *   - 到期触发：rpa-capture payload { ruleId } → ensureTask + runTask → 任务落库收口、进度写回
 *   - 单飞锁：作业执行中（startJob Promise 未收口）同一调度再到期 → skippedByLock，不重复触发
 *   - 断点续采：暂停后的未收口任务，下次到期触发复用同一任务只跑 pending 项
 *   - 载荷契约：旧 targets 载荷 / 缺 ruleId → rejected 可读原因；规则缺失异常不炸 tick
 *   - runNow：立即触发（后台执行）+ 执行期间单飞
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../../client/services/db/connection';
// 迁移注册链：v9/v10（comment-rpa/db）、v11（schedule-db）、v12（run-db）、v14（collect）在各域模块加载时注册
import '../../client/services/comment-rpa/db';
import '../../client/services/comment-rpa/schedule-db';
import '../../client/services/workflow/run-db';
import '../../client/services/collect/db';
import { createScheduler, type SchedulerHandle } from '../../client/services/scheduler';
import { scheduleStore } from '../../client/services/comment-rpa/schedule-db';
import { schedulerCollect } from '../../client/services/collect/facade';
import { collectStore } from '../../client/services/collect/db';
import { saveValidatedRule } from '../../client/services/collect/engine';
import type { CollectDeps } from '../../client/services/collect/engine';

/* ------------------------------ 假桥（DI：内存浏览器，支持在途门控） ------------------------------ */

type FakeRecord = Record<string, unknown>;

function makeFakeBridge(opts: {
  recordsByUrl?: Record<string, FakeRecord[]>;
  /** url → extract_page 前等待的门（单飞/暂停时序控制） */
  extractGateByUrl?: Record<string, Promise<void>>;
}) {
  const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
  const tabUrl = new Map<number, string>();
  let tabSeq = 1;
  const command = async (action: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    calls.push({ action, params });
    switch (action) {
      case 'open_url': {
        const tabId = tabSeq++;
        tabUrl.set(tabId, String(params.url));
        return { tabId };
      }
      case 'extract_page': {
        const url = tabUrl.get(Number(params.tabId))!;
        const gate = opts.extractGateByUrl?.[url];
        if (gate) await gate;
        return { records: (opts.recordsByUrl?.[url] ?? []).map((r) => ({ ...r })), nextSelectorFound: false, pageUrl: url };
      }
      case 'close_tab':
        return { closed: true };
      default:
        throw new Error(`未知指令：${action}`);
    }
  };
  const deps = (): CollectDeps => ({
    command,
    audit: { append: () => {} },
    clock: { now: () => new Date().toISOString(), nowMs: () => Date.now() },
  });
  return { command, deps, calls };
}

/** 组装被测调度器：startJob = 真 collect facade + 假桥 deps（与生产 bootstrap 同构，仅桥可换） */
function makeScheduler(bridge: ReturnType<typeof makeFakeBridge>): SchedulerHandle {
  return createScheduler({
    startJob: (payload) => schedulerCollect(payload, bridge.deps()),
  });
}

function ruleJson(id: string, urls: string[]): Record<string, unknown> {
  return {
    id,
    name: `调度测试规则 ${id}`,
    startUrls: urls,
    itemSelector: '.item',
    fields: [{ name: 'title', selector: '.t' }],
  };
}

/** 把调度拉成到期（直接写 past next_run_at；真实 SQL，不经 cron 等待） */
function makeDue(id: string): void {
  getDb().prepare(`UPDATE rpa_schedules SET next_run_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(id);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('until 条件超时');
    await sleep(10);
  }
}

beforeEach(() => {
  const d = getDb();
  d.exec(`DELETE FROM dataset; DELETE FROM task_items; DELETE FROM capture_tasks; DELETE FROM capture_rules; DELETE FROM rpa_schedules;`);
});

describe('到期触发（rpa-capture → collect 任务全链）', () => {
  it('payload {ruleId} → 建任务跑到收口：任务 Done、条目 ok、记录入库、last_run_at 写回', async () => {
    const bridge = makeFakeBridge({ recordsByUrl: { 'https://a.example.com/list': [{ title: 'A1' }, { title: 'A2' }] } });
    saveValidatedRule(ruleJson('rule-sched-1', ['https://a.example.com/list']), new Date().toISOString());
    const sched = scheduleStore.create({
      name: '每日采集', kind: 'rpa-capture', cronExpr: '* * * * *',
      payload: { ruleId: 'rule-sched-1' },
    });
    makeDue(sched.id);

    const outcome = await makeScheduler(bridge).tick();
    expect(outcome.triggered).toEqual([sched.id]);
    expect(outcome.rejected).toHaveLength(0);

    const tasks = collectStore.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ ruleId: 'rule-sched-1', status: 'Done', total: 1, done: 1, failed: 0 });
    expect(collectStore.listItems(tasks[0].id).map((i) => i.status)).toEqual(['ok']);
    expect(collectStore.listDataset({ taskId: tasks[0].id })).toHaveLength(2);

    const after = scheduleStore.get(sched.id)!;
    expect(after.lastRunAt).toBeTruthy();
    expect(after.nextRunAt && after.nextRunAt > '2020-01-01').toBe(true); // cron 重算写回
  });

  it('旧 targets 载荷 / 缺 ruleId → rejected 可读原因（不建任务）', async () => {
    const bridge = makeFakeBridge({});
    saveValidatedRule(ruleJson('rule-sched-2', ['https://a.example.com/list']), new Date().toISOString());
    const oldPayload = scheduleStore.create({ name: '旧载荷', kind: 'rpa-capture', cronExpr: '* * * * *', payload: { targets: [{ platform: 'douyin', keywords: ['装修'] }] } });
    const emptyPayload = scheduleStore.create({ name: '缺ruleId', kind: 'rpa-capture', cronExpr: '* * * * *', payload: {} });
    makeDue(oldPayload.id);
    makeDue(emptyPayload.id);

    const outcome = await makeScheduler(bridge).tick();
    expect(outcome.triggered).toHaveLength(0);
    expect(outcome.rejected.map((r) => r.id).sort()).toEqual([emptyPayload.id, oldPayload.id].sort());
    for (const r of outcome.rejected) {
      expect(r.reason).toContain('ruleId');
      expect(r.reason).toContain('targets'); // 提示旧载荷已删除
    }
    expect(collectStore.listTasks()).toHaveLength(0);
  });

  it('规则缺失等 startJob 异常 → 单条 rejected（不炸 tick，同轮其他调度照常触发）', async () => {
    const bridge = makeFakeBridge({ recordsByUrl: { 'https://b.example.com/list': [{ title: 'B1' }] } });
    saveValidatedRule(ruleJson('rule-sched-3', ['https://b.example.com/list']), new Date().toISOString());
    const bad = scheduleStore.create({ name: '规则缺失', kind: 'rpa-capture', cronExpr: '* * * * *', payload: { ruleId: 'rule-nope' } });
    const good = scheduleStore.create({ name: '正常', kind: 'rpa-capture', cronExpr: '* * * * *', payload: { ruleId: 'rule-sched-3' } });
    makeDue(bad.id);
    makeDue(good.id);

    const outcome = await makeScheduler(bridge).tick();
    expect(outcome.triggered).toEqual([good.id]);
    const badRejected = outcome.rejected.find((r) => r.id === bad.id)!;
    expect(badRejected.reason).toContain('任务执行异常');
    expect(badRejected.reason).toContain('rule-nope');
  });
});

describe('单飞锁（作业执行中不重复触发）', () => {
  it('同一调度作业在途：再到期 → skippedByLock；收口后正常触发', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bridge = makeFakeBridge({
      recordsByUrl: { 'https://a.example.com/list': [{ title: 'X' }] },
      extractGateByUrl: { 'https://a.example.com/list': gate },
    });
    saveValidatedRule(ruleJson('rule-sched-lock', ['https://a.example.com/list']), new Date().toISOString());
    const sched = scheduleStore.create({ name: '单飞', kind: 'rpa-capture', cronExpr: '* * * * *', payload: { ruleId: 'rule-sched-lock' } });
    makeDue(sched.id);

    const scheduler = makeScheduler(bridge);
    const first = scheduler.tick(); // 不 await：作业进入在途
    await until(() => bridge.calls.some((c) => c.action === 'extract_page')); // 在途确认

    makeDue(sched.id); // 模拟 cron 间隔短于作业时长：作业未收口又到期
    const second = await scheduler.tick();
    expect(second.skippedByLock).toEqual([sched.id]);
    expect(second.triggered).toHaveLength(0);
    expect(collectStore.listTasks()).toHaveLength(1); // 未重复建任务

    release();
    const firstOutcome = await first;
    expect(firstOutcome.triggered).toEqual([sched.id]);
    expect(collectStore.getTask(collectStore.listTasks()[0].id)!.status).toBe('Done');
  });
});

describe('断点续采（未收口任务复用）', () => {
  it('暂停后下次到期触发：复用同一任务，只跑 pending 项 → Done', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bridge = makeFakeBridge({
      recordsByUrl: {
        'https://u1.example.com/list': [{ title: 'u1' }],
        'https://u2.example.com/list': [{ title: 'u2' }],
        'https://u3.example.com/list': [{ title: 'u3' }],
      },
      extractGateByUrl: { 'https://u2.example.com/list': gate },
    });
    saveValidatedRule(ruleJson('rule-sched-resume', ['https://u1.example.com/list', 'https://u2.example.com/list', 'https://u3.example.com/list']), new Date().toISOString());
    const sched = scheduleStore.create({ name: '断点', kind: 'rpa-capture', cronExpr: '* * * * *', payload: { ruleId: 'rule-sched-resume' } });
    makeDue(sched.id);

    const scheduler = makeScheduler(bridge);
    const first = scheduler.tick();
    await until(() => bridge.calls.filter((c) => c.action === 'extract_page').length >= 2); // u2 在途
    const taskId = collectStore.listTasks()[0].id;
    getDb().prepare(`UPDATE capture_tasks SET status = 'Paused' WHERE id = ?`).run(taskId); // pauseTask 同款 DB 信号
    release();
    const firstOutcome = await first;
    expect(firstOutcome.triggered).toEqual([sched.id]);
    expect(collectStore.getTask(taskId)!.status).toBe('Paused');

    // 下次到期：ensureTask 复用 Paused 任务（不建新任务），只跑 pending 项
    makeDue(sched.id);
    const second = await scheduler.tick();
    expect(second.triggered).toEqual([sched.id]);
    expect(collectStore.listTasks()).toHaveLength(1);
    const task = collectStore.getTask(taskId)!;
    expect(task.status).toBe('Done');
    expect(collectStore.listItems(taskId).map((i) => i.status)).toEqual(['ok', 'ok', 'ok']);
    // u1/u2 不重复 extract（断点续采只跑 pending）
    const extractPages = bridge.calls.filter((c) => c.action === 'extract_page').length;
    expect(extractPages).toBe(3);
  });
});

describe('runNow（立即触发，后台执行 + 单飞）', () => {
  it('runNow：立即触发后台执行；执行期间再次 runNow 拒绝', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bridge = makeFakeBridge({
      recordsByUrl: { 'https://a.example.com/list': [{ title: 'N1' }] },
      extractGateByUrl: { 'https://a.example.com/list': gate },
    });
    saveValidatedRule(ruleJson('rule-sched-now', ['https://a.example.com/list']), new Date().toISOString());
    const sched = scheduleStore.create({ name: '立即执行', kind: 'rpa-capture', cronExpr: '0 9 * * *', payload: { ruleId: 'rule-sched-now' } });

    const scheduler = makeScheduler(bridge);
    const r1 = scheduler.runNow(sched.id);
    expect(r1.triggered).toBe(true);
    await until(() => bridge.calls.some((c) => c.action === 'extract_page'));
    expect(scheduleStore.get(sched.id)!.lastRunAt).toBeTruthy(); // 计入 last_run_at

    const r2 = scheduler.runNow(sched.id);
    expect(r2.triggered).toBe(false);
    expect(r2.reason).toContain('正在执行中');

    release();
    await until(() => collectStore.getTask(collectStore.listTasks()[0]?.id ?? '')?.status === 'Done');
    expect(collectStore.listTasks()).toHaveLength(1);
  });

  it('runNow：不存在的调度抛错', () => {
    const scheduler = makeScheduler(makeFakeBridge({}));
    expect(() => scheduler.runNow('sched-nope')).toThrow('不存在');
  });
});

describe('daily-report 分支（不受 B3 改造影响）', () => {
  it('onDailyReport 注入 → 到期触发回调并计 triggered', async () => {
    const scheduler = createScheduler({
      startJob: async () => ({ started: true, runId: '' }),
      onDailyReport: (payload) => {
        (globalThis as unknown as { __dailyReportPayload?: unknown }).__dailyReportPayload = payload;
      },
    });
    const sched = scheduleStore.create({ name: '日报', kind: 'daily-report', cronExpr: '* * * * *', payload: { days: 3 } });
    makeDue(sched.id);
    const outcome = await scheduler.tick();
    expect(outcome.triggered).toEqual([sched.id]);
    expect((globalThis as unknown as { __dailyReportPayload?: { days?: number } }).__dailyReportPayload).toEqual({ days: 3 });
  });

  it('onDailyReport 回调异常 → 单条 rejected（不炸 tick，单飞锁正常释放）', async () => {
    const scheduler = createScheduler({
      startJob: async () => ({ started: true, runId: '' }),
      onDailyReport: () => { throw new Error('日报落盘失败'); },
    });
    const sched = scheduleStore.create({ name: '日报', kind: 'daily-report', cronExpr: '* * * * *', payload: {} });
    makeDue(sched.id);
    const outcome = await scheduler.tick();
    expect(outcome.triggered).toEqual([]);
    expect(outcome.rejected).toEqual([{ id: sched.id, reason: '任务执行异常：日报落盘失败' }]);
    // 异常后单飞锁已释放：再次到期可正常重触发
    makeDue(sched.id);
    const second = await scheduler.tick();
    expect(second.rejected).toEqual([{ id: sched.id, reason: '任务执行异常：日报落盘失败' }]);
  });
});
