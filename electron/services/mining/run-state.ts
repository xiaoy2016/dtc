/**
 * 巡航运行状态（从 cruise.ts 拆出的独立模块）
 *
 * 职责：批次互斥（单批次进行中拒绝新批次）、中止标记、实时状态快照。
 * cruise.ts 负责主循环编排，本模块只管状态本身——读写全部经导出函数，无外部直改。
 */
import type { MiningCruiseStatus } from '../../shared/contract';

let currentRunId: string | null = null;
let abortRequested = false;
let cruiseStatus: MiningCruiseStatus = {
  running: false,
  phase: 'idle',
  detail: '空闲',
  targetsDone: 0,
  targetsTotal: 0,
  collected: 0,
  qualified: 0,
  failed: 0,
  shotsPending: 0,
};

export function isRunning(): boolean {
  return currentRunId !== null;
}

export function shouldAbort(): boolean {
  return abortRequested;
}

/** 开启批次（互斥：已有批次进行中直接抛错，调用方前置检查只是 UX 优化） */
export function startRun(): string {
  if (currentRunId) throw new Error('已有挖掘批次进行中，请先等待完成或暂停');
  const runId = `run_${Date.now().toString(36)}`;
  currentRunId = runId;
  abortRequested = false;
  return runId;
}

export function finishRun(): void {
  currentRunId = null;
}

export function requestAbort(): void {
  abortRequested = true;
}

/** 批次结束后复位中止标记（下一批次从中止态干净启动） */
export function resetAbort(): void {
  abortRequested = false;
}

export function getCruiseStatus(): MiningCruiseStatus {
  return { ...cruiseStatus };
}

export function setStatus(patch: Partial<MiningCruiseStatus>): void {
  cruiseStatus = { ...cruiseStatus, ...patch };
}
