/**
 * IPC 通道常量 · 获客意图域（v22 执行台主线）：campaign:*。
 * 单一来源：preload.ts 与 handler/campaigns.handler.ts 均引用本文件，禁止散落字符串。
 */
export const CAMPAIGN_LIST = 'campaign:list';
export const CAMPAIGN_UPSERT = 'campaign:upsert';
