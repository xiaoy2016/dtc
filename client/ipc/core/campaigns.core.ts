/**
 * IPC core · 获客意图域 —— 唯一实现入口（校验 → services/sqlite → 结果）。
 * IPC 与 MCP zhike_campaign_* 共用；MCP 侧返回 Campaign & {isNew} 后由适配层映射输出形状。
 */
import { campaignList, campaignUpsert } from '../../services/sqlite';
import { validateCampaignList, validateCampaignUpsert } from '../validator/campaigns.validator';

export function coreCampaignList(args: unknown) {
  return campaignList(validateCampaignList(args));
}

export function coreCampaignUpsert(args: unknown) {
  return campaignUpsert(validateCampaignUpsert(args));
}
