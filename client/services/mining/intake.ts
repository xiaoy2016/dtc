/**
 * 线索质检入库闸门编排层（T-AC-006 · mining:intake 单通道）
 *
 * 渲染层 qualified 证据唯一入库口：db/comment-lead-gate（单事务判定+写行）+
 * evidenceAttach（事务后逐条落盘，dedupe_key 随证据落库）+ 批次统计累计。
 * 统计 owner 在本模块（clearIntakeStats 随 clearShots 批次归零），
 * 经 MiningCruiseStatus.intake / MiningRunSummary.intake 透出（ack 终值口径同 shots）。
 */
import { normalizeContentKey } from './content-cursor';
import { commentLeadGateIntake } from '../db/comment-lead-gate';
import { evidenceAttach } from './evidence';
import type { CommentEvidence, MiningIntakeInput, MiningIntakeOutcome } from '../../shared/contract';
import type { MiningIntakeStats } from './types';
import { zeroIntakeStats } from './types';

/** 本批次闸门统计累计（批次级 owner；clearIntakeStats 在批次起点归零） */
let batchStats: MiningIntakeStats = zeroIntakeStats();

export function intakeStatsSnapshot(): MiningIntakeStats {
  return { ...batchStats };
}

export function clearIntakeStats(): void {
  batchStats = zeroIntakeStats();
}

/**
 * 质检入库单次调用：标准化/去重/质量标签/幂等在闸门事务内一次完成，
 * 幂等通过的证据目标再逐条落盘（单条失败不阻塞，updatedEvidence 只计成功条数）。
 */
export function miningIntake(input: MiningIntakeInput): MiningIntakeOutcome {
  const items = (input.items ?? []).filter(
    (i) => i && typeof i.authorName === 'string' && typeof i.commentText === 'string' && i.commentText.trim()
  );
  const base64 = input.evidence?.base64 ?? '';
  if (items.length === 0) {
    return { records: [], evidence: [], stats: zeroIntakeStats() };
  }

  // 证据幂等键的内容键部分：截图页面 URL 归一化（同内容异参数归一同键，与 cursor/指纹同源）
  const contentKey = normalizeContentKey(items[0]?.contentRef ?? '');
  const gate = commentLeadGateIntake(
    items,
    base64 ? { contentKey } : undefined
  );

  const evidence: CommentEvidence[] = [];
  let updatedEvidence = 0;
  const ocrText = (input.evidence?.ocrText ?? '').slice(0, 500);
  const platform = items[0]?.platform ?? '';
  for (const target of gate.evidenceTargets) {
    try {
      const record = evidenceAttach(target.leadId, base64, {
        ocrText,
        source: 'cruise',
        platform,
        dedupeKey: target.dedupeKey,
      });
      evidence.push(record);
      updatedEvidence += 1;
    } catch {
      // 单条证据失败不阻塞批次（与既有逐条 attach 行为一致）
    }
  }

  const perCall: MiningIntakeStats = {
    created: gate.created,
    updatedEvidence,
    dedupHits: gate.dedupHits,
    idempotentSkips: gate.idempotentSkips,
  };
  batchStats = {
    created: batchStats.created + perCall.created,
    updatedEvidence: batchStats.updatedEvidence + perCall.updatedEvidence,
    dedupHits: batchStats.dedupHits + perCall.dedupHits,
    idempotentSkips: batchStats.idempotentSkips + perCall.idempotentSkips,
  };

  return { records: gate.records, evidence, stats: perCall };
}
