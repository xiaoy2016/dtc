/**
 * IPC 参数校验 · 获客意图域（v22 执行台主线）：campaign:*。
 * 边界纪律：name 必填非空；status 为意图状态枚举（可选）。
 */
import { reqStr, optStr, optObj, optNum, optEnum } from './kit';
import type { CampaignListArgs, CampaignUpsertArgs } from '../interface/campaigns.interface';
import type { CampaignStatus } from '../../shared/contract/campaign';
import { CAMPAIGN_STATUS } from '../../shared/contract/campaign';

export const validateCampaignList = (args: unknown): CampaignListArgs => {
  const q = optObj(args, 'query') ?? {};
  return {
    status: optEnum(q, 'status', CAMPAIGN_STATUS) as CampaignStatus | undefined,
    limit: optNum(q, 'limit'),
  };
};

export const validateCampaignUpsert = (args: unknown): CampaignUpsertArgs => ({
  id: optStr(args, 'id'),
  name: reqStr(args, 'name'),
  goal: optStr(args, 'goal'),
  status: optEnum(args, 'status', CAMPAIGN_STATUS) as CampaignStatus | undefined,
  createdBy: optStr(args, 'createdBy'),
});
