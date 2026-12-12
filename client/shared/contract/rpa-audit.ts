/**
 * 采集审计 —— 共享数据契约（client/shared/contract，原 packages/comment-rpa/src/types.ts 拆分产物）
 *
 * 2026-12-11 收敛：旧评论 RPA 执行链删除后，本契约只保留仍在生产链路的审计两类型；
 * 旧作业/评论/分级/复核等类型（RpaJobTarget/CapturedComment/GradeResult/ReviewOutcome 等）
 * 已随死代码一并移除，可由 git 历史追溯。
 *
 * 设计纪律：只放"数据形状"，不含行为、不含 IO、不引用任何运行环境（node/electron）。
 */

/** 审计事件类型（全链路留痕；只保留采集/清理真实发出的事件） */
export type RpaAuditEvent =
  | 'job-start'
  | 'job-end'
  | 'selector-stale'
  | 'login-wall'
  | 'data-purged'
  /** B2 通用采集引擎（本地 Chrome 扩展通道）任务事件 */
  | 'collect-task'
  /** 溯源留痕：线索转换（comment_leads/b2b_companies → leads）等关键链路事件 */
  | 'trace';

/** 审计条目（append-only，落 rpa_audit_log） */
export interface RpaAuditEntry {
  id: string;
  runId: string;
  at: string;
  event: RpaAuditEvent;
  platform: string;
  scriptVersion: string;
  detail: string;
}
