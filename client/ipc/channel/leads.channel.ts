/**
 * IPC 通道常量 · 线索域：lead:*。
 * 单一来源：preload.ts 与 handler/leads.handler.ts 均引用本文件，禁止散落字符串。
 */
export const LEAD_LIST = 'lead:list';
export const LEAD_GET = 'lead:get';
export const LEAD_UPSERT = 'lead:upsert';
export const LEAD_BATCH_INSERT = 'lead:batchInsert';
export const LEAD_DUPE_LIST = 'lead:dupeList';
export const LEAD_DUPE_RESOLVE = 'lead:dupeResolve';
export const LEAD_MERGE = 'lead:merge';
export const LEAD_UNDO_MERGE = 'lead:undoMerge';
export const LEAD_UPDATE = 'lead:update';
export const LEAD_REVIEW_QUALITY = 'lead:reviewQuality';
export const LEAD_REMOVE = 'lead:remove';
export const LEAD_CONVERT_TO_CONTRACT = 'lead:convertToContract';
export const LEAD_CLEAR = 'lead:clear';
export const LEAD_COUNT = 'lead:count';
/* ---------- Agent 写通道（MCP zhike_create_lead / zhike_get_lead / zhike_add_followup / zhike_update_strategy_step 同源） ---------- */
export const LEAD_CREATE = 'lead:create';
export const LEAD_DETAIL = 'lead:detail';
export const LEAD_ADD_FOLLOWUP = 'lead:addFollowup';
export const LEAD_UPDATE_STRATEGY_STEP = 'lead:updateStrategyStep';
