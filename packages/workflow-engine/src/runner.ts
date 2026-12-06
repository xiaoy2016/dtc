/**
 * 工作流纯执行器（v15.0.3）—— 把 WorkflowDefinition + StepHandler 端口编排成一次运行
 *
 * 执行模型（对齐 comment-rpa/runner 的依赖注入模式）：
 *   - 引擎零 IO：步骤动作全部经 handlers[step.type] 由应用侧实现；本函数可在单测用假 handler 跑全流程
 *   - 参数传递：前序输出进 ctx.outputs（key = outputKey ?? step.id），lastOutput 快速透传
 *   - 失败语义：continueOnError=true 记 failed 继续批次（部分成功）；否则按重试策略重试，
 *     耗尽后整跑 failed 收口（已完成步骤的输出保留，供 Agent 观测）
 *   - 暂停语义：handler 返回 { status:'paused' } → 整跑 paused，resumeFrom = 当前步 seq（检查点基础）
 *   - 取消语义：每步边界检查 abort；中止收口 status='aborted'
 *
 * 智能分工纪律：引擎只做确定性编排；数据分析/语义判断不在引擎内（PRD 设计原则 ②）。
 */
import type {
  JsonValue,
  StepResult,
  WorkflowDefinition,
  WorkflowRunResult,
  WorkflowRunnerDeps,
  WorkflowStep,
  WorkflowStepUpdate,
} from './types';
import { validateInputs } from './validate';

/** 归一化 handler 返回值：void → done；裸 JsonValue → done+output；完整结构原样 */
function normalizeResult(raw: StepResult | JsonValue | void): StepResult {
  if (raw === undefined || raw === null) return { status: 'done' };
  if (typeof raw === 'object' && !Array.isArray(raw) && 'status' in (raw as object)) {
    return raw as StepResult;
  }
  return { status: 'done', output: raw as JsonValue };
}

/** 步骤生效的重试策略（step 级覆盖 definition 级） */
function retryOf(def: WorkflowDefinition, step: WorkflowStep): { maxRetries: number; backoffMs?: number } {
  return step.retry ?? def.retryPolicy;
}

/**
 * 续跑选项（A-1-5a：paused 检查点续跑）
 */
export interface WorkflowResumeOptions {
  /** 续跑起点（步骤 seq，含该步本身——paused 检查点指向待重跑的步；缺省 0 = 从头跑） */
  fromSeq?: number;
  /** 前序输出恢复材料（来自上次 result.outputs，键 = outputKey ?? step.id） */
  initialOutputs?: Record<string, JsonValue>;
}

/**
 * 执行一个工作流。
 * @param def    工作流定义（应先过 validateDefinition）
 * @param inputs 运行输入（先过 validateInputs）
 * @param runId  运行 id（调用方生成，贯穿持久化/日志）
 * @param deps   handler 表 + 时钟 + 可选中止/回调
 * @param opts   可选续跑选项（缺省 = 从头跑；fromSeq 越界/非法 fail-fast）
 */
export async function runWorkflow(
  def: WorkflowDefinition,
  inputs: Record<string, JsonValue> | undefined,
  runId: string,
  deps: WorkflowRunnerDeps,
  opts: WorkflowResumeOptions = {},
): Promise<WorkflowRunResult> {
  const { clock, abort, handlers, onStepStatus } = deps;
  const safeInputs = validateInputs(def, inputs);
  const startedAt = clock.now();

  // 续跑口径：fromSeq 必须落在 [0, steps.length)；起点前输出经 initialOutputs 恢复
  const fromSeq = opts.fromSeq ?? 0;
  if (!Number.isInteger(fromSeq) || fromSeq < 0 || fromSeq >= def.steps.length) {
    throw new Error(`fromSeq 非法（${String(opts.fromSeq)}），须为 [0, ${def.steps.length}) 内的整数`);
  }
  const outputs: Record<string, JsonValue> = { ...(opts.initialOutputs ?? {}) };
  // lastOutput 恢复：检查点前最后一个有输出的完成步
  let lastOutput: JsonValue | null = null;
  for (let i = fromSeq - 1; i >= 0; i--) {
    const key = def.steps[i].outputKey || def.steps[i].id;
    if (key in outputs) { lastOutput = outputs[key]; break; }
  }
  let finalStatus: WorkflowRunResult['status'] = 'done';
  let finalError: string | undefined;
  let resumeFrom: number | undefined;
  const steps: WorkflowStepUpdate[] = [];

  for (let seq = fromSeq; seq < def.steps.length; seq++) {
    const step = def.steps[seq];

    // 取消：步边界检查，优雅收口
    if (abort?.isAborted()) {
      finalStatus = 'aborted';
      finalError = '已取消';
      break;
    }

    const handler = handlers[step.type];
    const update: WorkflowStepUpdate = {
      seq, stepId: step.id, type: step.type,
      status: 'running', attempts: 0, startedAt: clock.now(),
    };
    const emit = (patch?: Partial<WorkflowStepUpdate>) => {
      // A-1-9：running 态（无 patch）不携带 finishedAt——未结束不给结束时间，观测口径不失真
      onStepStatus?.({
        ...update, ...patch,
        ...(patch ? { finishedAt: clock.now() } : {}),
      });
    };
    emit();

    // handler 缺位 = 定义与装配不一致，按该步失败处理（fail-fast 显性暴露，不静默跳过）
    if (!handler) {
      update.status = 'failed';
      update.error = `步骤类型「${step.type}」无可用 handler（引擎装配缺失）`;
      steps.push({ ...update });
      emit({ status: 'failed', error: update.error });
      if (step.continueOnError) continue;
      finalStatus = 'failed';
      finalError = update.error;
      break;
    }

    const policy = retryOf(def, step);
    const maxAttempts = 1 + policy.maxRetries;
    let result: StepResult | null = null;

    // 重试循环：抛错与返回 {status:'failed'} 同语义（都吃重试策略），A-1-1 统一口径
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        result = normalizeResult(
          await handler(step, {
            runId, workflowId: def.id, inputs: safeInputs,
            params: step.params ?? null, outputs, lastOutput,
          }),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        result = { status: 'failed', error: msg };
      }
      update.attempts = attempt;
      if (result.status !== 'failed') break;
      if (attempt < maxAttempts) continue; // 引擎不做 sleep（纯逻辑纪律），退避由 handler 自理
    }

    if (!result || result.status === 'failed') {
      update.status = 'failed';
      update.error = result?.error ?? '未知原因';
      steps.push({ ...update });
      emit({ status: 'failed', error: update.error });
      if (step.continueOnError) continue; // 失败隔离：继续批次
      finalStatus = 'failed';
      finalError = `步骤「${step.id}」失败（尝试 ${update.attempts} 次）：${update.error}`;
      break;
    }

    if (result.status === 'paused') {
      // human_approval 等闸门：整跑挂起，恢复点 = 当前步（重跑时从本步继续）
      update.status = 'paused';
      steps.push({ ...update });
      emit({ status: 'paused' });
      finalStatus = 'paused';
      resumeFrom = seq;
      break;
    }

    if (result.status === 'skipped') {
      update.status = 'skipped';
      steps.push({ ...update });
      emit({ status: 'skipped' });
      continue;
    }

    // done：输出并入 context（键 = outputKey ?? step.id；跳过 null 输出，不覆盖前序键）
    update.status = 'done';
    update.output = result.output;
    if (result.output !== undefined && result.output !== null) {
      const key = step.outputKey || step.id;
      outputs[key] = result.output;
      lastOutput = result.output;
    }
    steps.push({ ...update });
    emit({ status: 'done', output: result.output });
  }

  const finishedAt = clock.now();
  const base: WorkflowRunResult = {
    runId,
    workflowId: def.id,
    version: def.version,
    status: finalStatus,
    steps,
    outputs,
    startedAt,
    finishedAt,
  };
  if (finalError) base.error = finalError;
  if (resumeFrom !== undefined) base.resumeFrom = resumeFrom;
  return base;
}
