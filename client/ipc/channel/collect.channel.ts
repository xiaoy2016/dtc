/**
 * IPC 通道常量 · 采集执行台域（只读窗口）：collect:*。
 * 原位于 services/collect/ipc.ts（服务域自注册），8 层架构归位迁入 ipc/。
 * 单一来源：preload.ts 与 handler/collect.handler.ts 均引用本文件，禁止散落字符串。
 */
export const COLLECT_TASKS = 'collect:tasks';
export const COLLECT_TASK_STATUS = 'collect:taskStatus';
export const COLLECT_RULES = 'collect:rules';
export const COLLECT_DATASET = 'collect:dataset';
export const COLLECT_TRACE = 'collect:trace';
export const COLLECT_EVIDENCE_READ = 'collect:evidenceRead';
export const COLLECT_EVIDENCE_OPEN = 'collect:evidenceOpen';
/* ---------- 采集触发/管理通道（MCP zhike_ext_* / zhike_rule_set / zhike_task_* / zhike_dataset_export 同源） ---------- */
export const COLLECT_EXT_STATUS = 'collect:extStatus';
export const COLLECT_EXT_TABS = 'collect:extTabs';
export const COLLECT_EXT_OPEN = 'collect:extOpen';
export const COLLECT_EXT_CLOSE = 'collect:extClose';
export const COLLECT_EXT_SNAPSHOT = 'collect:extSnapshot';
export const COLLECT_RULE_SET = 'collect:ruleSet';
export const COLLECT_EXT_TASK_RUN = 'collect:extTaskRun';
export const COLLECT_TASK_RETRY = 'collect:taskRetry';
export const COLLECT_TASK_PAUSE = 'collect:taskPause';
export const COLLECT_DATASET_EXPORT = 'collect:datasetExport';
