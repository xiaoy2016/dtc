/**
 * 采集器注册表（一个渠道一个文件，编排层零平台硬编码；沿 doc3 渠道操作文件模式）。
 * 新增渠道 = 新建采集器文件 + 在此注册一行。
 *
 * v0.4.2 变更（业务确认）：挖掘范围 = 公域平台（每次挖掘手动选平台）；
 * 自有账号评论采集器（owned）暂缓接入 UI，文件保留待后续启用（登记见 doc4/02）。
 */
import type { CommentCollector } from './types';
import { tiktokCollector } from './tiktok';
import { kuaishouCollector } from './kuaishou';
import { rednoteCollector } from './rednote';
import { wechatChannelsCollector } from './wechat-channels';
import { officialAccountCollector } from './official-account';
import { publicDouyinCollector } from './public-douyin';
import { publicRedNoteCollector } from './public-rednote';
import { publicKuaishouCollector } from './public-kuaishou';
import { publicZhihuCollector } from './public-zhihu';
import { publicTiebaCollector } from './public-tieba';

const REGISTRY: Record<string, CommentCollector> = {
  // —— 公域（v0.4.2 默认挖掘范围）——
  PublicDouyin: publicDouyinCollector,
  PublicRedNote: publicRedNoteCollector,
  PublicKuaishou: publicKuaishouCollector,
  PublicZhihu: publicZhihuCollector,
  PublicTieba: publicTiebaCollector,
  // —— 自有账号（暂缓：UI 未接入，保留实现待后续启用）——
  TikTok: tiktokCollector,
  Kuaishou: kuaishouCollector,
  RedNote: rednoteCollector,
  WeChatChannels: wechatChannelsCollector,
  OfficialAccount: officialAccountCollector,
};

export function getCollector(platform: string): CommentCollector | null {
  return REGISTRY[platform] ?? null;
}

export function listCollectorPlatforms(): string[] {
  return Object.keys(REGISTRY);
}

export type { CommentCollector };
