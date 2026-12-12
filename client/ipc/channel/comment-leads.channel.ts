/**
 * IPC 通道常量 · 评论线索域（获客专题 v0.4）：commentLead:*。
 * 单一来源：preload.ts 与 handler/comment-leads.handler.ts 均引用本文件，禁止散落字符串。
 */
export const COMMENT_LEAD_LIST = 'commentLead:list';
export const COMMENT_LEAD_GET = 'commentLead:get';
export const COMMENT_LEAD_UPSERT = 'commentLead:upsert';
export const COMMENT_LEAD_ADVANCE = 'commentLead:advance';
export const COMMENT_LEAD_SET_QUALITY = 'commentLead:setQuality';
export const COMMENT_LEAD_LINK_LEAD = 'commentLead:linkLead';
export const COMMENT_LEAD_IMPORT_AS_LEAD = 'commentLead:importAsLead';
export const COMMENT_LEAD_REMOVE = 'commentLead:remove';
export const COMMENT_LEAD_STATS = 'commentLead:stats';
/* ---------- Agent 写通道（MCP zhike_write_comment_leads / zhike_update_comment_lead / zhike_import_comment_lead 同源） ---------- */
export const COMMENT_LEAD_WRITE = 'commentLead:write';
export const COMMENT_LEAD_UPDATE = 'commentLead:update';
export const COMMENT_LEAD_IMPORT_AUTO = 'commentLead:importAuto';
