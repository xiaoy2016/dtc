/**
 * 工作流步骤 handler 装配（v16 · B3）—— 把既有能力接入工作流步骤类型
 *
 * 纪律（PRD 设计原则 ①）：handler 只做"既有能力的流程化串联"，不重写采集/转线索逻辑：
 *   - capture（browser_extract）：collect 采集引擎语义（B3 通道）——ruleId/rule + urls →
 *     ensureTask + runTask（await 到任务收口，输出任务摘要；依赖注入可测）
 *   - review_gate（human_approval）：存在待复核评论 → paused（Agent/人工处理后 workflow_resume 续跑）
 *   - to_leads（database_save）：复核通过项经 commentLeadUpsertBatch 聚合入库
 *   - export_csv（file_export）：buildLeadsCsv 落盘（失败不阻塞主链，registry 已声明 continueOnError）
 */
import path from 'node:path';
import fs from 'node:fs';
import { getDb, getDbPath } from '../db/connection';
import { commentLeadUpsertBatch } from '../db/comment-leads';
import type { CommentLeadUpsertInput, ExecutionLogEntry } from '../../shared/contract';
import type { GradedComment } from '../../../packages/comment-rpa/src/types';
import type { StepContext, StepResult, WorkflowStep } from '../../../packages/workflow-engine/src';
import { buildLeadsCsv } from '../mcp-http/export-csv';
import { captureStore } from '../comment-rpa/db';
import { browserCommand } from '../bridge/browser-bridge';
import { rpaAudit } from '../comment-rpa/db';
import { runTask, createTask, ensureTask, type CollectDeps } from '../collect/engine';

export interface WorkflowHandlerDeps {
  /** 导出目录（缺省 <db 目录>/exports） */
  exportDir?: string;
  /** 导出条数上限 */
  exportLimit?: number;
  /** 采集指令通道（测试注入假桥；缺省 browser-bridge 真通道） */
  collectCommand?: CollectDeps['command'];
}

/** 采集步骤输入（collect 通道契约）：ruleId（已存规则）或内联 rule 二选一，urls 可覆盖起始 URL */
interface CollectStepInput {
  ruleId?: string;
  rule?: unknown;
  urls?: string[];
}

/** 从采集步骤输出取全部采集 run id（A-1-4b：多账号批次每 run 独立落库，须逐 run 查询） */
function captureRunIds(ctxOutputs: Record<string, unknown>): string[] {
  const capture = ctxOutputs['capture'] as { runIds?: string[]; runId?: string; batchRunId?: string } | undefined;
  if (Array.isArray(capture?.runIds) && capture.runIds.length > 0) return capture.runIds;
  const single = capture?.runId ?? capture?.batchRunId;
  return single ? [single] : [];
}

/** handler 函数签名（StepHandler 的参数形态，逐个注解避免隐式 any） */
type H = (step: WorkflowStep, ctx: StepContext) => Promise<StepResult | unknown>;

/** 组装 handler 表（executor 的 handlers 参数；键 = WorkflowStepType） */
export function createWorkflowHandlers(deps: WorkflowHandlerDeps = {}) {
  /** 采集指令通道：DI 假桥（测试）优先，缺省 browser-bridge 真通道 */
  const collectCommand = deps.collectCommand ?? browserCommand;

  const handlers: Record<string, H> = {
    /* ---------- browser_extract：collect 采集任务（建任务 → 跑到收口 → 任务摘要） ---------- */
    browser_extract: async (_step: WorkflowStep, ctx: StepContext) => {
      const input = (ctx.inputs ?? {}) as CollectStepInput;
      const collectDeps: CollectDeps = {
        command: collectCommand,
        audit: rpaAudit,
        clock: { now: () => new Date().toISOString(), nowMs: () => Date.now() },
      };
      const at = new Date().toISOString();
      // 内联 rule → 建任务；ruleId → ensureTask（复用未收口任务 = 断点续采）
      let taskId: string;
      if (input.rule !== undefined && input.rule !== null) {
        taskId = createTask(input.rule, input.urls, at).taskId;
      } else if (typeof input.ruleId === 'string' && input.ruleId.trim()) {
        taskId = ensureTask(input.ruleId.trim(), input.urls, at).taskId;
      } else {
        throw new Error('采集步骤缺少输入：ruleId（已存规则 id）或 rule（内联规则对象）二选一');
      }
      const summary = await runTask(taskId, collectDeps);
      return {
        status: summary.status === 'Failed' ? 'failed' : 'done',
        output: {
          taskId: summary.taskId,
          ruleId: summary.ruleId,
          status: summary.status,
          total: summary.total,
          done: summary.done,
          failed: summary.failed,
          captured: summary.captured,
        },
      };
    },

    /* ---------- human_approval：复核闸（待复核存在 → paused） ---------- */
    human_approval: async (_step: WorkflowStep, ctx: StepContext) => {
      const runIds = captureRunIds(ctx.outputs);
      if (runIds.length === 0) {
        return { status: 'done', output: { pendingCount: 0, note: '无采集运行上下文，闸门放行' } };
      }
      // A-1-4b：逐 run 聚合待复核（多账号批次下评论按 run id 落库）
      let pendingRows: GradedComment[] = [];
      for (const rid of runIds) {
        const rows = captureStore.listComments({ runId: rid, reviewStatus: 'pending', limit: 2000 }) as GradedComment[];
        pendingRows = pendingRows.concat(rows);
      }
      if (pendingRows.length > 0) {
        return {
          status: 'paused',
          output: {
            runId: runIds[0],
            runIds,
            pendingCount: pendingRows.length,
            hint: '使用 zhike_rpa_approve/ignore 复核后，workflow_resume 续跑',
          },
        };
      }
      return { status: 'done', output: { runIds, pendingCount: 0 } };
    },

    /* ---------- database_save：复核通过项转线索 ---------- */
    database_save: async (_step: WorkflowStep, ctx: StepContext) => {
      const runIds = captureRunIds(ctx.outputs);
      if (runIds.length === 0) return { status: 'skipped', output: { note: '无采集运行 id，跳过转线索' } };
      // A-1-4b：逐 run 聚合复核通过项
      let approved: GradedComment[] = [];
      for (const rid of runIds) {
        const rows = captureStore.listComments({ runId: rid, reviewStatus: 'approved', limit: 2000 }) as GradedComment[];
        approved = approved.concat(rows);
      }
      if (approved.length === 0) return { status: 'skipped', output: { note: '无复核通过项，跳过转线索' } };

      const items: CommentLeadUpsertInput[] = approved.map((c) => ({
        platform: c.platform,
        channelAccountId: c.accountId ?? null,
        contentRef: c.contentRef ?? '',
        sourceType: 'public',
        authorName: c.authorName,
        commentText: c.commentText,
        intentScore: c.score,
        intentSignals: c.hitReasons,
        logEntry: {
          at: new Date().toISOString(),
          action: 'analyze',
          detail: `工作流转线索（runs ${runIds.join(',')}）`,
          result: c.score >= 40 ? '有效线索' : '低分保留',
        } satisfies ExecutionLogEntry,
      }));
      const res = commentLeadUpsertBatch(items);
      return {
        status: 'done',
        output: { created: res.created, updated: res.updated, approved: approved.length, runIds },
      };
    },

    /* ---------- file_export：导出线索 CSV（失败不阻塞主链） ---------- */
    file_export: async (): Promise<StepResult> => {
      const { csv, count } = buildLeadsCsv(getDb(), deps.exportLimit ?? 5000);
      if (count === 0) return { status: 'skipped', output: { note: '无线索可导出' } };
      const dir = deps.exportDir ?? path.join(path.dirname(getDbPath()), 'exports');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `workflow-leads-${Date.now()}.csv`);
      fs.writeFileSync(file, '\ufeff' + csv, 'utf8'); // BOM：Excel 直开中文不乱码
      return { status: 'done', output: { file, count } };
    },
  };
  return handlers;
}
