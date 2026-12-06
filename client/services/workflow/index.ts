/**
 * 工作流域出口（barrel）
 * 主进程 IPC / MCP 工具层只从此处取能力，隔离内部实现。
 */
export { listDefinitions, getDefinition } from './registry';
export { createWorkflowExecutor } from './executor';
export type { WorkflowExecutor, WorkflowExecutorDeps, WorkflowRunOptions } from './executor';
export { workflowRunStore } from './run-db';
export type { WorkflowRunRow, WorkflowRunStatus } from './run-db';
