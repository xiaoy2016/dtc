/**
 * IPC 通道常量 · 飞轮域（v17.8 Skill 闭环）：flywheel:*。
 * 快照固化 / 转化判断 / 飞轮经验（MCP zhike_snapshot_* / zhike_assess_conversion /
 * zhike_record_experience / zhike_list_experience 同源）。
 * 单一来源：preload.ts 与 handler/flywheel.handler.ts 均引用本文件，禁止散落字符串。
 */
export const FLYWHEEL_SNAPSHOT_SAVE = 'flywheel:snapshotSave';
export const FLYWHEEL_SNAPSHOT_LIST = 'flywheel:snapshotList';
export const FLYWHEEL_ASSESS_CONVERSION = 'flywheel:assessConversion';
export const FLYWHEEL_EXPERIENCE_RECORD = 'flywheel:experienceRecord';
export const FLYWHEEL_EXPERIENCE_LIST = 'flywheel:experienceList';
