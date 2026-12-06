/**
 * 工作流引擎纯逻辑包统一出口（v15.0）
 *
 * 导出纪律：只导出"类型 / 纯函数 / 常量"，不导出任何 IO 实现（同 packages/comment-rpa）。
 * 应用侧（client/services/workflow）实现 StepHandler 端口后，经本包组装成完整执行服务。
 */

// 类型契约
export type {
  JsonValue,
  WorkflowStepType,
  WorkflowField,
  WorkflowRetryPolicy,
  WorkflowStep,
  WorkflowDefinition,
  ClockPort,
  AbortPort,
  StepContext,
  StepResult,
  StepHandler,
  WorkflowRunnerDeps,
  WorkflowStepUpdate,
  WorkflowRunResult,
} from './types';
export { WORKFLOW_STEP_TYPES } from './types';

// 校验
export { validateDefinition, validateInputs } from './validate';

// 纯执行器
export { runWorkflow } from './runner';
export type { WorkflowResumeOptions } from './runner';
