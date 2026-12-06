/**
 * 工作流引擎类型契约（v15.0 · 纯逻辑包，零依赖）
 *
 * 口径（LeadPilot PRD §5/§6 · docs/参考/LeadPilot-PRD-v1.0.md）：
 *   - 内置工作流 = 可版本化、可测试、可复用的标准模块（定义 + 输入 schema + 步骤 + 重试 + MCP/Skill 映射）
 *   - 步骤优先使用确定性程序逻辑（StepHandler 端口由应用侧实现）；语义判断交给外部 AI，不在引擎内做推理节点
 *   - 与 comment-rpa 包同一纪律：本包只导出类型/纯函数，不持有 IO；执行驱动权在调用方
 *
 * schema 设计决策（ADR，自行决策）：input/output schema 用**字段列表**（name/type/required）而非完整
 * JSON Schema——保持零依赖纯逻辑（不引 Zod/ajv），校验语义足够（必填 + 类型），完整 JSON Schema
 * 校验留到 v17 平台化阶段需要时再评估。
 */

/** JSON 安全值（步骤参数/输出的统一载体） */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [k: string]: JsonValue };

/** 工作流步骤类型（PRD §6 步骤枚举） */
export type WorkflowStepType =
  | 'api_request'
  | 'browser_open'
  | 'browser_snapshot'
  | 'browser_extract'
  | 'data_normalize'
  | 'data_deduplicate'
  | 'data_validate'
  | 'database_save'
  | 'file_export'
  | 'human_approval';

export const WORKFLOW_STEP_TYPES: readonly WorkflowStepType[] = [
  'api_request', 'browser_open', 'browser_snapshot', 'browser_extract',
  'data_normalize', 'data_deduplicate', 'data_validate',
  'database_save', 'file_export', 'human_approval',
];

/** 字段 schema（PRD §9.2 字段结构同风格） */
export interface WorkflowField {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  required?: boolean;
  description?: string;
}

/** 重试策略（definition 级默认 + step 级覆盖） */
export interface WorkflowRetryPolicy {
  /** 额外重试次数（0 = 不重试；总尝试 = 1 + maxRetries） */
  maxRetries: number;
  /** 重试间隔 ms（引擎纯逻辑不做 sleep，仅记录；退避由应用侧 handler 自理） */
  backoffMs?: number;
}

/** 单个步骤定义 */
export interface WorkflowStep {
  /** 步骤 id（definition 内唯一；也是输出键的默认值） */
  id: string;
  type: WorkflowStepType;
  label?: string;
  /** 静态参数（执行时原样并入步骤上下文 ctx.params） */
  params?: JsonValue;
  /** 失败不中断批次：记 failed 继续后续步骤（默认 false = 失败即整跑失败） */
  continueOnError?: boolean;
  /** 步骤级重试（缺省用 definition.retryPolicy） */
  retry?: WorkflowRetryPolicy;
  /** 输出在 context 里的键名（默认 = step.id） */
  outputKey?: string;
}

/** 工作流定义（内置工作流的标准模块形态） */
export interface WorkflowDefinition {
  id: string;
  name: string;
  version: string;
  description: string;
  /** 输入字段 schema（workflow_run 参数校验口径） */
  inputFields: WorkflowField[];
  /** 输出字段 schema（结果结构口径，供 Agent 理解返回内容） */
  outputFields: WorkflowField[];
  steps: WorkflowStep[];
  /** 所需权限（PRD §14.2 权限键，预留） */
  requiredPermissions?: string[];
  /** 映射的 MCP 工具（本工作流内部会用到/对应的工具面，供 workflow_get 展示） */
  mcpTools?: string[];
  /** 对应 Skill id（Skill 系统映射，预留） */
  skillId?: string;
  retryPolicy: WorkflowRetryPolicy;
  supportsPause: boolean;
  supportsResume: boolean;
}

/* ------------------------------------------------------------------ */
/* 执行期契约                                                           */
/* ------------------------------------------------------------------ */

/** 时钟端口（可注入假时钟测试） */
export interface ClockPort {
  now(): string;
}

/** 中止端口（取消语义；与 comment-rpa AbortPort 同构） */
export interface AbortPort {
  isAborted(): boolean;
}

/** 步骤执行上下文（handler 的全部可见信息） */
export interface StepContext {
  runId: string;
  workflowId: string;
  /** 本次 workflow_run 的输入（已过 schema 校验） */
  inputs: Record<string, JsonValue>;
  /** 静态参数（step.params） */
  params: JsonValue | null;
  /** 前序步骤输出（key = outputKey ?? step.id；continueOnError 失败的步骤无输出） */
  outputs: Record<string, JsonValue>;
  /** 上一成功步骤的输出（快速透传场景） */
  lastOutput: JsonValue | null;
}

/** 步骤结果（handler 可返回完整结构；只返回 JsonValue 时视为 done+output；void 视为 done） */
export interface StepResult {
  status: 'done' | 'skipped' | 'failed' | 'paused';
  output?: JsonValue;
  error?: string;
}

/** 步骤 handler 端口（按 step.type 分发；IO 全部在此实现，引擎零 IO） */
export type StepHandler = (step: WorkflowStep, ctx: StepContext) => Promise<StepResult | JsonValue | void>;

/** 引擎依赖集合（同 comment-rpa RunnerDeps 注入模式） */
export interface WorkflowRunnerDeps {
  clock: ClockPort;
  /** 取消信号（缺省视为不中止） */
  abort?: AbortPort;
  /** 按 step.type 分发的 handler 表；缺某 type 视为该步失败（fail-fast，可在 UI/工具层提前暴露） */
  handlers: Partial<Record<WorkflowStepType, StepHandler>>;
  /** 步骤状态回调（主进程进度广播/落库钩子） */
  onStepStatus?: (update: WorkflowStepUpdate) => void;
}

/* ------------------------------------------------------------------ */
/* 执行记录                                                             */
/* ------------------------------------------------------------------ */

/** 单步执行明细（持久化/观测口径） */
export interface WorkflowStepUpdate {
  seq: number;
  stepId: string;
  type: WorkflowStepType;
  status: 'running' | 'done' | 'skipped' | 'failed' | 'paused';
  attempts: number;
  output?: JsonValue;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

/** 一次工作流执行的收口结果 */
export interface WorkflowRunResult {
  runId: string;
  workflowId: string;
  version: string;
  status: 'done' | 'failed' | 'aborted' | 'paused';
  /** 失败/中止原因（done/paused 时缺省） */
  error?: string;
  steps: WorkflowStepUpdate[];
  /** 各步骤输出（key = outputKey ?? step.id） */
  outputs: Record<string, JsonValue>;
  startedAt: string;
  finishedAt: string;
  /** paused 时的恢复点：下次从此步 seq 续跑（检查点的基础） */
  resumeFrom?: number;
}
