/**
 * 建联执行器注册表（一个渠道一个文件；公众号无互动 API 不建执行器）。
 * 新增渠道 = 新建执行器文件 + 在此注册一行。
 */
import type { Engager } from './types';
import { tiktokEngager } from './tiktok';
import { kuaishouEngager } from './kuaishou';
import { rednoteEngager } from './rednote';
import { wechatChannelsEngager } from './wechat-channels';

const REGISTRY: Record<string, Engager> = {
  TikTok: tiktokEngager,
  Kuaishou: kuaishouEngager,
  RedNote: rednoteEngager,
  WeChatChannels: wechatChannelsEngager,
};

/**
 * 公域平台 → 同平台互动执行器。
 * 修复：挖掘产出的线索 platform 是公域键（PublicDouyin 等），
 * 执行器注册在自有渠道键（TikTok 等）下——不映射则公域线索的
 * 自动回复（L2）与确认发送（L1）全部「无执行器」失效。
 */
const PUBLIC_TO_OWNED: Record<string, string> = {
  PublicDouyin: 'TikTok',
  PublicRedNote: 'RedNote',
  PublicKuaishou: 'Kuaishou',
};

export function getEngager(platform: string): Engager | null {
  return REGISTRY[platform] ?? REGISTRY[PUBLIC_TO_OWNED[platform] ?? ''] ?? null;
}

export type { Engager };
