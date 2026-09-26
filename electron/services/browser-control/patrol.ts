/**
 * 浏览器控制模块 —— 巡视引擎
 *
 * 从 mining/cruise.ts 的巡航编排里抽离出「通用巡视」能力，不再绑定挖掘语义：
 *
 *   巡视 = 打开目标页 → 循环[导航 → 拟人停留 → 内容采集] → 直到
 *     a) 列表 × 轮数 走完；
 *     b) 达到单批时长上限（拟人保护，默认 40 分钟）；
 *     c) 人工停止（abort 即时生效，200ms 粒度响应）。
 *
 * 每站产出 BrowserPatrolStop（标题/可见文本/可选截图），进度经主窗广播
 * `browserctl:patrol-progress`，终态广播 `browserctl:patrol-result`。
 */
import { BrowserWindow } from 'electron';
import type {
  BrowserControlMode,
  BrowserPatrolOptions,
  BrowserPatrolProgress,
  BrowserPatrolResult,
  BrowserPatrolStatus,
  BrowserPatrolStop,
} from './types';
import { createSession } from './controller';

const DEFAULT_DWELL: [number, number] = [3000, 8000];
/** 单批时长上限（拟人保护） */
const DEFAULT_MAX_DURATION_MS = 40 * 60 * 1000;
const MAX_ROUNDS = 20;
const MAX_URLS = 200;

/* ---------- 运行状态（模块级单批互斥，模式同 mining/run-state） ---------- */

let currentRunId: string | null = null;
let abortRequested = false;
let status: BrowserPatrolStatus = {
  running: false,
  runId: null,
  index: 0,
  total: 0,
  round: 1,
  rounds: 1,
  detail: '空闲',
};

export function isPatrolRunning(): boolean {
  return currentRunId !== null;
}

export function requestPatrolAbort(): void {
  abortRequested = true;
}

export function getPatrolStatus(): BrowserPatrolStatus {
  return { ...status };
}

/** 进度/结果广播（所有主窗收；窗口可能正在销毁，失败不影响巡视） */
function emit(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {
      // 忽略广播失败
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function randBetween(min: number, max: number): number {
  return Math.floor(min + Math.random() * Math.max(1, max - min));
}

/** 可中止 sleep：200ms 粒度切片，abort 即时生效 */
async function sleepAbortable(ms: number): Promise<void> {
  let left = ms;
  while (left > 0) {
    if (abortRequested) return;
    const step = Math.min(200, left);
    await sleep(step);
    left -= step;
  }
}

/**
 * 启动巡视批次（互斥：已有批次进行中直接抛错）。
 * 进度/结果经窗口广播推送；批次结束后向 IPC 调用方返回终值。
 */
export async function runPatrol(
  input: BrowserPatrolOptions
): Promise<BrowserPatrolResult> {
  if (currentRunId) throw new Error('已有巡视批次进行中，请先等待完成或停止');

  const urls = (input.urls ?? []).filter((u) => typeof u === 'string' && u.startsWith('http'));
  if (urls.length === 0) throw new Error('巡视目标为空（仅支持 http/https）');
  if (urls.length > MAX_URLS) throw new Error(`巡视目标过多（上限 ${MAX_URLS}）`);

  const rounds = Math.min(Math.max(1, input.rounds ?? 1), MAX_ROUNDS);
  const dwell = input.dwellMs ?? DEFAULT_DWELL;
  const maxDurationMs = input.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const captureText = input.capture?.text !== false;
  const captureShot = input.capture?.screenshot === true;
  const textLimit = input.capture?.textLimit;
  const mode: BrowserControlMode = input.mode ?? 'embedded';

  const runId = `patrol_${Date.now().toString(36)}`;
  currentRunId = runId;
  abortRequested = false;

  const startedAt = new Date().toISOString();
  const total = urls.length * rounds;
  const stops: BrowserPatrolStop[] = [];
  const deadline = Date.now() + maxDurationMs;
  let finalStatus: 'Done' | 'Aborted' = 'Done';
  let result: BrowserPatrolResult;

  const pushProgress = (p: Omit<BrowserPatrolProgress, 'runId' | 'total' | 'rounds'>) => {
    emit('browserctl:patrol-progress', { ...p, runId, total, rounds } satisfies BrowserPatrolProgress);
  };

  const patchStatus = (patch: Partial<BrowserPatrolStatus>) => {
    status = { ...status, ...patch, running: true, runId };
  };

  patchStatus({ index: 0, total, round: 1, rounds, detail: '准备巡视', startedAt });

  try {
    const session = createSession({
      id: input.sessionId ?? 'patrol-default',
      mode,
      accountName: '巡视现场',
      platform: 'Patrol',
    });

    outer: for (let round = 1; round <= rounds; round++) {
      for (let i = 0; i < urls.length; i++) {
        if (abortRequested) { finalStatus = 'Aborted'; break outer; }
        if (Date.now() > deadline) {
          pushProgress({
            phase: 'done', index: i, round, url: urls[i],
            message: `已达单批时长上限（${Math.round(maxDurationMs / 60000)} 分钟），巡视收尾`,
          });
          break outer;
        }

        const url = urls[i];
        patchStatus({ index: i, round, detail: `第 ${round}/${rounds} 轮：导航 ${url.slice(0, 60)}` });
        pushProgress({ phase: 'navigating', index: i, round, url, message: `导航 ${url.slice(0, 60)}…` });

        const t0 = Date.now();
        const stop: BrowserPatrolStop = { url, ok: false, durationMs: 0, at: new Date().toISOString() };

        try {
          await session.navigate(url);
        } catch (e) {
          stop.error = e instanceof Error ? e.message : String(e);
          stop.durationMs = Date.now() - t0;
          stops.push(stop);
          continue;
        }

        // 拟人停留：区间内随机；abort 即时生效
        const dwellMs = randBetween(dwell[0], dwell[1]);
        pushProgress({
          phase: 'dwelling', index: i, round, url,
          message: `停留观看 ${(dwellMs / 1000).toFixed(1)}s`,
        });
        await sleepAbortable(dwellMs);
        if (abortRequested) { finalStatus = 'Aborted'; break outer; }

        // 内容采集
        if (captureText || captureShot) {
          pushProgress({ phase: 'capturing', index: i, round, url, message: '采集页面内容' });
          try {
            const content = await session.getContent({
              screenshot: captureShot,
              ...(textLimit ? { textLimit } : {}),
            });
            stop.ok = true;
            stop.title = content.title;
            stop.textLength = content.textLength;
            if (captureText) stop.text = content.text;
            if (captureShot && content.screenshotBase64) stop.screenshot = content.screenshotBase64;
          } catch (e) {
            // 导航成功但采集失败：记部分成功原因，不中断整批
            stop.error = e instanceof Error ? e.message : String(e);
            stop.ok = Boolean(stop.title);
          }
        } else {
          stop.ok = true;
        }
        stop.durationMs = Date.now() - t0;
        stops.push(stop);
      }
    }

    if (abortRequested) finalStatus = 'Aborted';
  } finally {
    currentRunId = null;
    abortRequested = false;
    result = {
      runId,
      status: finalStatus,
      stops,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
    status = { ...status, running: false, runId: null, detail: finalStatus === 'Aborted' ? '巡视已中止' : '巡视完成' };
    emit('browserctl:patrol-result', result);
  }

  return result;
}
