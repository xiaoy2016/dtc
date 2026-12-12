/**
 * IPC core · 飞轮域（采集快照 / 转化判断 / 飞轮经验）—— 唯一实现入口。
 * MCP-only 平铺形状操作；未来开 IPC 通道直接复用。
 * 存在性/枚举/三选一校验在 services/sqlite/flywheel 内收口，core 只做形状取整。
 */
import {
  snapshotSave, snapshotList, assessConversion, experienceRecord, experienceList,
  requireFlywheelTables,
} from '../../services/sqlite/flywheel';
import { EXPERIENCE_CATEGORIES } from '../../services/sqlite/flywheel';
import { requireStr } from './args';

/** 保存采集快照（platform + sourceUrl 必填） */
export function coreSnapshotSave(a: Record<string, unknown>) {
  return snapshotSave({
    platform: requireStr(a, 'platform'),
    sourceUrl: requireStr(a, 'sourceUrl'),
    sourceTitle: typeof a.sourceTitle === 'string' ? a.sourceTitle : undefined,
    sourceType: typeof a.sourceType === 'string' ? a.sourceType : undefined,
    taskId: typeof a.taskId === 'string' ? a.taskId : undefined,
    datasetId: typeof a.datasetId === 'string' ? a.datasetId : undefined,
    ruleId: typeof a.ruleId === 'string' ? a.ruleId : undefined,
    campaignId: typeof a.campaignId === 'string' ? a.campaignId : undefined,
    contentSample: typeof a.contentSample === 'string' ? a.contentSample : undefined,
    contentCount: Number(a.contentCount) || 0,
    snapshotJson: a.snapshotJson,
    capturedAt: typeof a.capturedAt === 'string' ? a.capturedAt : undefined,
  });
}

/** 查询采集快照（campaignId/platform/taskId 过滤） */
export function coreSnapshotList(a: Record<string, unknown>) {
  return snapshotList({
    campaignId: typeof a.campaignId === 'string' && a.campaignId.trim() ? a.campaignId.trim() : undefined,
    platform: typeof a.platform === 'string' && a.platform.trim() ? a.platform.trim() : undefined,
    taskId: typeof a.taskId === 'string' && a.taskId.trim() ? a.taskId.trim() : undefined,
    limit: Math.min(Math.max(Number(a.limit) || 50, 1), 500),
  });
}

/** 转化判断留痕（三选一主体；校验在 service 层） */
export function coreAssessConversion(a: Record<string, unknown>) {
  requireFlywheelTables();
  return assessConversion({
    leadId: typeof a.leadId === 'string' ? a.leadId : undefined,
    commentLeadId: typeof a.commentLeadId === 'string' ? a.commentLeadId : undefined,
    subjectRef: typeof a.subjectRef === 'string' ? a.subjectRef : undefined,
    verdict: String(a.verdict ?? ''),
    score: Number(a.score) || 0,
    criteriaVersion: typeof a.criteriaVersion === 'string' ? a.criteriaVersion : undefined,
    signals: a.signals,
    evidence: a.evidence,
    excludedReasons: a.excludedReasons,
    note: typeof a.note === 'string' ? a.note : undefined,
    campaignId: typeof a.campaignId === 'string' ? a.campaignId : undefined,
  });
}

/** 沉淀飞轮经验（category/pattern/lesson 必填） */
export function coreExperienceRecord(a: Record<string, unknown>) {
  return experienceRecord({
    category: String(a.category ?? ''),
    pattern: requireStr(a, 'pattern'),
    lesson: requireStr(a, 'lesson'),
    campaignId: typeof a.campaignId === 'string' ? a.campaignId : undefined,
    round: Number(a.round) || 1,
    platform: typeof a.platform === 'string' ? a.platform : undefined,
    verdict: typeof a.verdict === 'string' ? a.verdict : undefined,
    confidence: Number(a.confidence) || 0,
    evidenceRefs: a.evidenceRefs,
  });
}

/** 读取飞轮经验（confidence 倒序） */
export function coreExperienceList(a: Record<string, unknown>) {
  return experienceList({
    category: typeof a.category === 'string' && a.category.trim() ? a.category.trim() : undefined,
    campaignId: typeof a.campaignId === 'string' && a.campaignId.trim() ? a.campaignId.trim() : undefined,
    minConfidence: Number(a.minConfidence),
    limit: Math.min(Math.max(Number(a.limit) || 10, 1), 100),
  });
}

/** 经验类别枚举（适配层 schema 用） */
export { EXPERIENCE_CATEGORIES };
