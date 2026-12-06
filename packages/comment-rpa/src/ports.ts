/**
 * 评论采集 RPA —— 数据链端口（依赖倒置）
 *
 * 本包保留数据链语义（capture_run / comment_capture / rule-engine / 审计）：
 *   - 纯逻辑（rule-engine / dedupe / audit-model）只依赖端口，不认识 electron / sqlite。
 *   - 应用侧（client/services/comment-rpa/*）实现端口，负责真实 IO。
 *
 * 浏览器执行端口（BrowserPort/SessionPort/RhythmPort 等）已随 Playwright 通道删除：
 * 唯一采集通道改为「用户本地 Chrome + Chrome 扩展 MV3」（docs/工作流/05-扩展采集引擎MVP.md）。
 */

import type {
  CapturedComment,
  CapturedContent,
  GradedComment,
  CommentQuery,
  IntentGrade,
  RpaAuditEntry,
  RpaJobInput,
  RpaRunSummary,
} from './types';

/* ------------------------------------------------------------------ */
/* 时钟端口：留存期计算 / runId 生成需要可注入时钟（单测冻结时间）        */
/* ------------------------------------------------------------------ */

/** 时钟端口（注入以便单测冻结时间） */
export interface ClockPort {
  /** ISO 时间字符串 */
  now(): string;
  /** epoch 毫秒 */
  nowMs(): number;
}

/* ------------------------------------------------------------------ */
/* 存储 / 审计端口：数据链的持久化出口                                    */
/* ------------------------------------------------------------------ */

/** 结构化评论持久化端口 */
export interface CaptureStorePort {
  /** 创建批次行（runId 由发起方统一生成并贯穿全链路，保证 finishRun 可关联） */
  createRun(runId: string, input: RpaJobInput, startedAt: string, scriptVersion: string): void;
  /** 批量保存评论（内部按 id 幂等） */
  saveComments(comments: CapturedComment[]): void;
  /**
   * 批量保存内容实体（视频/笔记，内部按 content_ref+platform 幂等 upsert）。
   * 评论经 contentRef 挂在内容之下。
   */
  saveContent(contents: CapturedContent[]): void;
  /** 覆盖写入分级结果（按 id 更新 score/grade/hitReasons） */
  saveGrades(grades: Array<{ id: string; score: number; grade: IntentGrade; hitReasons: string[] }>): void;
  /** 结束批次 */
  finishRun(summary: RpaRunSummary): void;
  /** 查询评论（复核工作台） */
  listComments(query: CommentQuery): GradedComment[];
  /** 批量设置复核状态（返回成功 id；单条场景即长度为 1 的批量） */
  setReviewStatusBatch(ids: string[], status: GradedComment['reviewStatus']): string[];
  /** 按留存期清理，返回删除行数 */
  purgeOlderThan(cutoffIso: string): number;
}

/** 审计端口（append-only） */
export interface AuditPort {
  append(entry: RpaAuditEntry): void;
}
