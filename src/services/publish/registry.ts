/**
 * 渠道注册表 —— 渲染层工具（registry 镜像的静态访问器）
 *
 * 渠道知识（标签 / 分级 / 能力 / 凭证 schema / 半自动指引）的唯一数据源在主进程
 * adapter descriptor，渲染层经 store 镜像读取；本文件只提供与平台无关的
 * 纯工具（模式标签 / 平台映射），不重复维护渠道元数据。
 */
import type {
  ChannelAccountMode,
  ChannelDescriptor,
  ChannelPlatform,
} from '../../../electron/shared/contract';

export const MODE_LABEL: Record<ChannelAccountMode, string> = {
  api: 'API 直投',
  'semi-auto': '半自动',
};

export const TIER_LABEL: Record<ChannelDescriptor['tier'], string> = {
  L1: '官方直投',
  L2: '受限直投',
  L3: '半自动',
};

/** 投放平台（排期 ContentPlatform）→ 渠道账号平台的映射：一一对应 */
export function toChannelPlatform(platform: string): ChannelPlatform | null {
  if (
    platform === 'TikTok' ||
    platform === 'WeChatChannels' ||
    platform === 'OfficialAccount' ||
    platform === 'RedNote' ||
    platform === 'Kuaishou'
  ) {
    return platform;
  }
  return null;
}
