/**
 * 评论采集 RPA 纯逻辑包统一出口
 *
 * 导出纪律：只导出"类型 / 纯函数 / 常量"，不导出任何 IO 实现。
 * 应用侧（client/services/comment-rpa）实现 ports 接口后，经本包类型组装成完整模块。
 * 渲染层只经由 client/shared/contract.ts re-export 取契约，不直接 import 本包。
 *
 * 浏览器执行语义模块（runner/rhythm/queue/orchestrator/parse-script/脚本契约）
 * 已随 Playwright 通道删除；唯一采集通道 = 用户本地 Chrome + MV3 扩展（B 阶段接入）。
 */

// 类型契约
export type {
  IntentGrade,
  ReviewStatus,
  RpaAuditEvent,
  RpaJobTarget,
  RpaJobInput,
  CapturedComment,
  RuleHit,
  GradeResult,
  GradedComment,
  RpaRunSummary,
  RpaAuditEntry,
  CommentQuery,
  ReviewOutcome,
} from './types';

// 端口
export type { ClockPort, CaptureStorePort, AuditPort } from './ports';

// 规则引擎
export type { SignalRule, RuleConfig } from './rule-engine';
export { DEFAULT_RULE_CONFIG, scoreComment, toGrade, formatHitReasons, SIGNAL_LABELS } from './rule-engine';

// 去重
export { normalizeKeyPart, makeCommentId, normalizeContentKey, dedupeRows } from './dedupe';

// 审计与留存
export { DEFAULT_RETENTION_DAYS, makeAuditEntry, retentionCutoff, makeRunId } from './audit-model';

// cron 调度解析（v14.0 调度器纯逻辑）
export type { CronFields } from './cron';
export { parseCron, nextRun } from './cron';
