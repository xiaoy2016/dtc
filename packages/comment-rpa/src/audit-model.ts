/**
 * 审计模型 + 留存期计算（纯函数，ADR-0031 合规）
 *
 * 合规要求：全链路留痕 + 数据留存期 + 一键清除。
 * 本文件提供纯函数：审计条目构造、留存截止日计算；落盘由应用侧 AuditPort/CaptureStorePort 实现。
 */

import type { RpaAuditEntry, RpaAuditEvent } from './types';
import type { ClockPort } from './ports';

/** 默认留存天数（90 天，可配置） */
export const DEFAULT_RETENTION_DAYS = 90;

/** 构造一条审计条目（id 由调用方注入的 clock + 序号生成，保持纯函数） */
export function makeAuditEntry(input: {
  seq: number;
  clock: ClockPort;
  runId: string;
  event: RpaAuditEvent;
  platform: string;
  scriptVersion: string;
  detail: string;
}): RpaAuditEntry {
  const { clock, seq } = input;
  return {
    id: `rpaudit_${clock.nowMs().toString(36)}_${seq.toString(36)}`,
    runId: input.runId,
    at: clock.now(),
    event: input.event,
    platform: input.platform,
    scriptVersion: input.scriptVersion,
    detail: input.detail,
  };
}

/**
 * 计算留存截止 ISO：now - retentionDays。
 * @param clock 注入时钟（便于单测冻结时间）
 * @param retentionDays 留存天数（缺省 90）
 */
export function retentionCutoff(clock: ClockPort, retentionDays = DEFAULT_RETENTION_DAYS): string {
  return new Date(clock.nowMs() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

/** 生成 runId（rpa_ + 时间戳 36 进制 + 4 位随机段；同毫秒两次调用也唯一） */
export function makeRunId(clock: ClockPort): string {
  const rand = Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0');
  return `rpa_${clock.nowMs().toString(36)}_${rand}`;
}
