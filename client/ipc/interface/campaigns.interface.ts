/**
 * IPC 接口定义 · 获客意图域（v22 执行台主线）：campaign:*（主进程侧）。
 * 实体类型复用 shared/contract.ts（渲染层契约同源）。
 */
import type { Campaign, CampaignStatus } from '../../shared/contract/campaign';

export type { Campaign, CampaignStatus };

/** WorkBuddy 下发/更新意图：存在则更新 name/goal/status，不存在则创建 */
export interface CampaignUpsertInput {
  id?: string;
  name: string;
  goal?: string;
  status?: CampaignStatus;
  createdBy?: string;
}

/* ---------- 查询 ---------- */
export interface CampaignListArgs { status?: CampaignStatus; limit?: number }
export type CampaignListResult = Campaign[];

/* ---------- 新建/更新 ---------- */
export type CampaignUpsertArgs = CampaignUpsertInput;
export type CampaignUpsertResult = Campaign;
