/**
 * 工作流执行器装配（v15.1.3）—— 把纯内核 runWorkflow 接上 SQLite 持久化 + 取消信号
 *
 * 职责边界：
 *   - 编排语义在 packages/workflow-engine（纯逻辑，可单测）；
 *   - 本文件只做：runId 生成 / 落库（runs 行 + 逐步 steps upsert）/ 状态机写回 / 取消注册表。
 *   - handler 表由创建方注入（bootstrap / 测试桩），registry 只管定义。
 *
 * 状态机：pending（create）→ running（启动即置）→ done | failed | aborted | paused（收口 result_json 全文）。
 */
import { randomUUID } from 'node:crypto';
import {
  runWorkflow,
  validateDefinition,
  validateInputs,
} from '../../../packages/workflow-engine/src';
import type {
  AbortPort,
  ClockPort,
  StepHandler,
  WorkflowDefinition,
  WorkflowResumeOptions,
  WorkflowRunResult,
  WorkflowStepType,
} from '../../../packages/workflow-engine/src';
import { getDefinition as registryGetDefinition, listDefinitions as registryListDefinitions } from './registry';
import { workflowRunStore } from './run-db';

/** 系统时钟（ISO 字符串） */
const systemClock: ClockPort = { now: () => new Date().toISOString() };

export interface WorkflowExecutorDeps {
  /** 按 step.type 分发的 handler 表（应用侧装配 facade 能力；缺 type 该步失败） */
  handlers: Partial<Record<WorkflowStepType, StepHandler>>;
  /** 定义来源（可选注入；缺省用内置 registry。注入的定义同样过 validateDefinition 校验——
   *  与注册表纪律一致：非法定义创建执行器时即抛错，不带病运行） */
  definitions?: WorkflowDefinition[];
}

function resolveDefinitions(deps: WorkflowExecutorDeps): {
  getDefinition(id: string): WorkflowDefinition | null;
  listDefinitions(): WorkflowDefinition[];
} {
  if (!deps.definitions) {
    return { getDefinition: registryGetDefinition, listDefinitions: registryListDefinitions };
  }
  for (const def of deps.definitions) validateDefinition(def);
  const defs = deps.definitions;
  return {
    getDefinition: (id) => defs.find((w) => w.id === id) ?? null,
    listDefinitions: () => defs,
  };
}

export interface WorkflowRunOptions {
  /** 触发来源（desktop | mcp | scheduler），Task Center 的 Source 列 */
  triggeredBy?: string;
}

export function createWorkflowExecutor(deps: WorkflowExecutorDeps) {
  const { getDefinition, listDefinitions } = resolveDefinitions(deps);
  /** 运行中 run 的取消信号（runId → AbortPort；含具体 aborted 字段供 cancel 翻转） */
  const aborts = new Map<string, AbortPort & { aborted: boolean }>();

  /** 启动一次执行（start/resume 共用）：注册取消信号 → 置 running → 引擎收口/兜底落库 */
  function launch(
    def: WorkflowDefinition,
    inputs: Record<string, unknown>,
    runId: string,
    opts: WorkflowResumeOptions = {},
  ): Promise<WorkflowRunResult> {
    const abort: AbortPort & { aborted: boolean } = { aborted: false, isAborted() { return this.aborted; } };
    aborts.set(runId, abort);
    workflowRunStore.setStatus(runId, 'running', { startedAt: systemClock.now() });

    return runWorkflow(def, inputs as never, runId, {
      clock: systemClock,
      abort,
      handlers: deps.handlers,
      onStepStatus: (u) => workflowRunStore.saveStep(runId, u),
    }, opts)
      .then((result) => {
        workflowRunStore.setStatus(runId, result.status, {
          result,
          error: result.error,
          finishedAt: result.finishedAt,
        });
        return result;
      })
      // A-1-3：执行期意外 reject（如持久化故障经 onStepStatus 抛出）——
      // 兜底把 run 行收口为 failed，不留僵尸 running；错误继续向调用方传播
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        workflowRunStore.setStatus(runId, 'failed', {
          error: `执行器异常收口：${msg}`,
          finishedAt: systemClock.now(),
        });
        throw err;
      })
      .finally(() => aborts.delete(runId));
  }

  return {
    /**
     * 异步触发：立即返回 runId 与完成 promise（MCP workflow_run 的非阻塞口径，PRD §11.4）。
     * 启动期失败（工作流不存在 / 参数不合法）同步抛错；执行期失败经 promise 暴露并落库。
     */
    start(
      workflowId: string,
      inputs: Record<string, unknown>,
      options: WorkflowRunOptions = {},
    ): { runId: string; promise: Promise<WorkflowRunResult> } {
      const def: WorkflowDefinition | null = getDefinition(workflowId);
      if (!def) {
        throw new Error(`工作流不存在：${workflowId}（可用：${listDefinitions().map((w) => w.id).join(', ')}）`);
      }
      // 输入门禁（与引擎内校验同口径，提前抛错让调用方拿到明确参数问题）
      validateInputs(def, inputs as never);

      const runId = `wfrun-${randomUUID()}`;
      workflowRunStore.create({
        runId,
        workflowId: def.id,
        workflowVersion: def.version,
        inputs,
        triggeredBy: options.triggeredBy ?? 'desktop',
      });
      return { runId, promise: launch(def, inputs, runId) };
    },

    /**
     * 续跑 paused 的运行（A-1-5b）：从检查点 resumeFrom 重跑该步及其后续，
     * 前序输出经首轮 result.outputs 恢复（检查点材料）。同一 runId，不新建行。
     */
    resume(runId: string): { runId: string; promise: Promise<WorkflowRunResult> } {
      const row = workflowRunStore.get(runId);
      if (!row) throw new Error(`工作流运行不存在：${runId}`);
      if (row.status !== 'paused') {
        throw new Error(`仅 paused 状态可续跑（运行 ${runId} 当前：${row.status}）`);
      }
      const resumeFrom = row.result?.resumeFrom;
      if (typeof resumeFrom !== 'number') {
        throw new Error(`运行 ${runId} 缺少恢复点（resumeFrom），无法续跑`);
      }
      const def = getDefinition(row.workflowId);
      if (!def) throw new Error(`工作流定义已不存在：${row.workflowId}`);
      if (resumeFrom >= def.steps.length) {
        throw new Error(`恢复点越界（${resumeFrom} ≥ 步骤数 ${def.steps.length}），工作流定义可能已变更`);
      }
      const promise = launch(def, row.inputs, runId, {
        fromSeq: resumeFrom,
        initialOutputs: row.result?.outputs ?? {},
      });
      return { runId, promise };
    },

    /** 取消运行中的工作流（步边界优雅收口为 aborted） */
    cancel(runId: string): boolean {
      const abort = aborts.get(runId);
      if (!abort) return false;
      abort.aborted = true;
      return true;
    },

    /** 运行状态（runs 行 + 步骤明细） */
    status(runId: string): { run: ReturnType<typeof workflowRunStore.get>; steps: ReturnType<typeof workflowRunStore.stepsForRun> } | null {
      const run = workflowRunStore.get(runId);
      if (!run) return null;
      return { run, steps: workflowRunStore.stepsForRun(runId) };
    },
  };
}

export type WorkflowExecutor = ReturnType<typeof createWorkflowExecutor>;
