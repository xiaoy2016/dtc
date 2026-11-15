/**
 * 巡航运行状态（从 cruise.ts 拆出的独立模块）
 *
 * 职责：批次互斥（单批次进行中拒绝新批次）、中止标记、实时状态快照。
 * cruise.ts 负责主循环编排，本模块只管状态本身——读写全部经导出函数，无外部直改。
 *
 * 持久化：运行状态写入 run-state.json，进程崩溃后可检测中断批次并提示用户。
 */
import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
import type { MiningCruiseStatus } from '../../shared/contract';
import { zeroIntakeStats, zeroRhythm, zeroShotMetrics } from './types';

interface PersistedRunState {
  runId: string | null;
  status: MiningCruiseStatus;
  at: number;
}

let currentRunId: string | null = null;
let abortRequested = false;
let cruiseStatus: MiningCruiseStatus = {
  runId: '',
  running: false,
  phase: 'idle',
  detail: '空闲',
  targetsDone: 0,
  targetsTotal: 0,
  collected: 0,
  qualified: 0,
  failed: 0,
  shotsPending: 0,
  shotsDropped: 0,
  shots: zeroShotMetrics(),
  intake: zeroIntakeStats(),
  rhythm: zeroRhythm(),
  skippedByCursor: 0,
  skippedByFingerprint: 0,
};

function statePath(): string {
  return path.join(app.getPath('userData'), 'mining-run-state.json');
}

function persistRunState(): void {
  if (!currentRunId) return;
  try {
    const data: PersistedRunState = { runId: currentRunId, status: cruiseStatus, at: Date.now() };
    fs.writeFileSync(statePath(), JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // 写盘失败不阻断运行
  }
}

function clearPersistedRunState(): void {
  try {
    if (fs.existsSync(statePath())) fs.unlinkSync(statePath());
  } catch {
    // 忽略
  }
}

/** 启动时检查上次是否有未完成的批次（崩溃恢复） */
export function checkInterruptedRun(): { runId: string; status: MiningCruiseStatus } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(), 'utf-8')) as PersistedRunState;
    if (raw.runId && raw.status?.running) {
      return { runId: raw.runId, status: raw.status };
    }
  } catch {
    // 文件不存在或解析失败
  }
  return null;
}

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
  // T-AC-007：runId 进实时状态（Agent start_cruise 发起即取回批次 id）
  cruiseStatus = { ...cruiseStatus, runId };
  persistRunState();
  return runId;
}

export function finishRun(): void {
  currentRunId = null;
  cruiseStatus = { ...cruiseStatus, runId: '', running: false };
  clearPersistedRunState();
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
  if (currentRunId) persistRunState();
}
