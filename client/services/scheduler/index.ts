/**
 * 客户端侧调度服务（v16 · B3）—— 无人值守获客闭环的最小执行基座
 *
 * 职责：
 *   - tick 循环：每 60s 扫描 rpa_schedules 中到期的启用任务并触发
 *   - 触发分发：rpa-capture → collect 采集任务（payload { ruleId, urls? }，B3 通道改造）；
 *     daily-report → 注入回调（v14.1 挂接）
 *   - 单飞锁：同一调度的作业执行期间（startJob Promise 未收口）不重复触发——
 *     长采集任务跨多个 tick 时，后续 tick 对该调度记 skippedByLock
 *   - 崩溃恢复：start() 时补跑 past-due 任务一次 + 修复缺失 next_run_at 的脏行
 *
 * 可测试性：createScheduler 依赖注入（startJob / onDailyReport / 时钟 / tick 间隔），
 * 测试用假时钟 + 手动 tick() 驱动 + 可控 Promise 假桥，不依赖真实 setInterval。
 */
import { scheduleStore, type ScheduleRow, type ScheduleKind } from '../comment-rpa/schedule-db';
import { nextRun } from '../../../packages/comment-rpa/src/index';

/** rpa-capture 调度载荷（collect 通道契约：旧 targets 载荷已随 Playwright 通道删除） */
export interface CollectSchedulePayload {
  ruleId?: string;
  urls?: string[];
}

export interface StartJobResult {
  started: boolean;
  runId: string;
  reason?: string;
}

export interface SchedulerDeps {
  /** 采集作业入口（生产传 collect facade.schedulerCollect；测试注入假桥）。
   *  返回 Promise：作业执行期间调度器持单飞锁（同一调度不重复触发）。 */
  startJob: (payload: CollectSchedulePayload) => Promise<StartJobResult>;
  /** 日报任务回调（v14.1 挂接 buildDailyReport；未注入则日报任务跳过并记录） */
  onDailyReport?: (payload: { days?: number }) => unknown;
  /** 时钟（可注入假时钟；默认系统时间） */
  now?: () => number;
  /** tick 间隔毫秒（默认 60_000；测试可缩短或直接手动 tick） */
  tickMs?: number;
}

export interface TickOutcome {
  /** 本 tick 触发成功的调度 id */
  triggered: string[];
  /** 被单飞锁跳过的调度 id（作业仍在执行中） */
  skippedByLock: string[];
  /** 触发但作业未启动的调度（含失败原因） */
  rejected: Array<{ id: string; reason: string }>;
}

export interface SchedulerHandle {
  start(): void;
  stop(): void;
  /** 手动驱动一轮扫描（测试/内部复用）：作业执行期间会 await（单飞锁跨 tick 持有） */
  tick(): Promise<TickOutcome>;
  /** 立即触发指定调度（zhike_schedule_run_now）：不经 cron 等待，计入 last_run_at；
   *  作业后台执行（不阻塞调用方），执行期间单飞锁生效。 */
  runNow(id: string): { triggered: boolean; reason?: string };
}

/** 进行中的调度（单飞锁：同一 id 作业执行期间不重入） */
const executing = new Set<string>();

/** 触发时刻写回：last_run_at = 触发时刻，next_run_at = cron 重算（先写回防下个 tick 重复触发） */
function markTriggeredNow(s: ScheduleRow, deps: SchedulerDeps): boolean {
  const now = () => (deps.now ? deps.now() : Date.now());
  try {
    const nextMs = nextRun(s.cronExpr, now());
    scheduleStore.markTriggered(
      s.id,
      new Date(now()).toISOString(),
      nextMs === null ? new Date(now() + 86_400_000).toISOString() : new Date(nextMs).toISOString(),
    );
    return true;
  } catch {
    return false; // 写回失败放弃本次触发，避免无限重触发
  }
}

/** 执行调度任务体（在单飞锁内调用）：rpa-capture → await startJob；daily-report → 同步回调 */
async function executeSchedule(s: ScheduleRow, deps: SchedulerDeps, outcome: TickOutcome): Promise<void> {
  try {
    if (s.kind === 'rpa-capture') {
      let r: StartJobResult;
      try {
        r = await deps.startJob(s.payload as CollectSchedulePayload);
      } catch (err) {
        // A-3-3 加固延续：startJob 异常（坏 payload/桥未连/规则缺失等）只拒绝本条任务，
        // 不炸掉本 tick 的后续调度处理
        const msg = err instanceof Error ? err.message : String(err);
        outcome.rejected.push({ id: s.id, reason: `任务执行异常：${msg}` });
        return;
      }
      if (r.started) {
        outcome.triggered.push(s.id);
      } else {
        outcome.rejected.push({ id: s.id, reason: r.reason ?? '作业未启动' });
      }
    } else if (s.kind === 'daily-report') {
      if (!deps.onDailyReport) {
        outcome.rejected.push({ id: s.id, reason: 'daily-report 回调未挂接（v14.1）' });
      } else {
        const days = typeof s.payload.days === 'number' ? s.payload.days : undefined;
        deps.onDailyReport(days === undefined ? {} : { days });
        outcome.triggered.push(s.id);
      }
    } else {
      outcome.rejected.push({ id: s.id, reason: `未知任务类型：${s.kind as string}` });
    }
  } catch (err) {
    // 任务体兜底（daily-report 回调落盘失败等）：只拒绝本条，不炸 tick / runNow 的 Promise 链
    const msg = err instanceof Error ? err.message : String(err);
    outcome.rejected.push({ id: s.id, reason: `任务执行异常：${msg}` });
  } finally {
    executing.delete(s.id);
  }
}

/** 创建调度器（不自动启动；start 后按 tickMs 循环） */
export function createScheduler(deps: SchedulerDeps): SchedulerHandle {
  let timer: ReturnType<typeof setInterval> | null = null;

  async function tick(): Promise<TickOutcome> {
    const now = deps.now ? deps.now() : Date.now();
    const outcome: TickOutcome = { triggered: [], skippedByLock: [], rejected: [] };
    let due: ScheduleRow[];
    try {
      due = scheduleStore.due(new Date(now).toISOString());
    } catch {
      return outcome; // 库异常：本 tick 静默跳过，下个 tick 重试
    }
    // 各调度并发执行（互不阻塞）；同一调度的单飞锁在 executeSchedule 内维护
    await Promise.all(
      due.map(async (s) => {
        if (executing.has(s.id)) {
          outcome.skippedByLock.push(s.id);
          return;
        }
        if (!markTriggeredNow(s, deps)) {
          outcome.rejected.push({ id: s.id, reason: '写回调度状态失败' });
          return;
        }
        executing.add(s.id);
        await executeSchedule(s, deps, outcome);
      }),
    );
    return outcome;
  }

  /** 启动：崩溃恢复（补跑 past-due + 修复脏行）后进入 tick 循环 */
  function start(): void {
    try {
      scheduleStore.repairMissingNextRun();
    } catch { /* 恢复失败不阻塞启动，tick 仍会按已有 next_run_at 工作 */ }
    void tick(); // 启动即扫一轮：覆盖「停机期间错过的窗口」（每任务补跑一次）
    if (timer === null) {
      timer = setInterval(() => {
        try { void tick(); } catch { /* tick 内部已兜底，防御进程级崩溃 */ }
      }, deps.tickMs ?? 60_000);
      // 不 unref：主进程调度器是核心职责，不因无引用而被回收
    }
  }

  function stop(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  /** 立即触发：写回 last_run_at/next_run_at 后后台执行（单飞锁持有到作业收口） */
  function runNow(id: string): { triggered: boolean; reason?: string } {
    const s = scheduleStore.get(id);
    if (!s) throw new Error(`调度 ${id} 不存在`);
    if (executing.has(s.id)) return { triggered: false, reason: '该调度正在执行中' };
    if (!markTriggeredNow(s, deps)) return { triggered: false, reason: '写回调度状态失败' };
    executing.add(s.id);
    // 后台执行（采集可长达分钟级，不阻塞工具调用）；异常已在 executeSchedule 内收敛
    const outcome: TickOutcome = { triggered: [], skippedByLock: [], rejected: [] };
    void executeSchedule(s, deps, outcome);
    return { triggered: true };
  }

  return { start, stop, tick, runNow };
}

/** 任务类型对外枚举（MCP 工具 schema 用） */
export const SCHEDULE_KIND_LIST: readonly ScheduleKind[] = ['rpa-capture', 'daily-report'];
