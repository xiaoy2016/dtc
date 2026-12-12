/**
 * IPC Handler · 获客意图域（v22 执行台主线）：campaign:*。
 * 接口统一架构（2026-12-11）：handler 只做「通道绑定 + withChannelLog/guard 包装」，
 * 业务语义收口在 ipc/core/campaigns.core.ts（MCP zhike_campaign_* 共用同一 core）。
 */
import { ipcMain } from 'electron';
import { CAMPAIGN_LIST, CAMPAIGN_UPSERT } from '../channel/campaigns.channel';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { coreCampaignList, coreCampaignUpsert } from '../core/campaigns.core';

export function registerCampaignsHandler(): void {
  /** 分页查询获客意图（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(CAMPAIGN_LIST, withChannelLog(CAMPAIGN_LIST, guard((_e, args) => coreCampaignList(args))));
  /** 新建或更新获客意图（按 id 判定插入/更新），返回意图记录 */
  ipcMain.handle(CAMPAIGN_UPSERT, withChannelLog(CAMPAIGN_UPSERT, guard((_e, args) => coreCampaignUpsert(args))));
}
