/**
 * 渠道注册表 —— 装配点
 *
 * 新增渠道的完整步骤：
 * 1. 在 contract.ts 的 ChannelPlatform 中补充平台字面量
 * 2. 新建 adapters/<platform>.ts（直投实现 adapter；半自动用 createSemiautoAdapter）
 * 3. 在下方 ADAPTERS 数组注册一行
 *
 * 渲染层 UI 与主进程调用全部经注册表分发，不出现平台名 if/else。
 */
import type { ChannelDescriptor, ChannelPlatform } from '../../../shared/contract';
import type { ChannelAdapter } from './types';
import { wechatOaAdapter } from '../adapters/wechat-oa';
import { wechatChannelsAdapter } from '../adapters/wechat-channels';
import { tiktokAdapter } from '../adapters/tiktok';
import { kuaishouAdapter } from '../adapters/kuaishou';
import { rednoteAdapter } from '../adapters/rednote';

const ADAPTERS: ChannelAdapter[] = [
  wechatOaAdapter,
  wechatChannelsAdapter,
  tiktokAdapter,
  kuaishouAdapter,
  rednoteAdapter,
];

/** 按平台取 adapter（未注册返回 undefined，由调用方兜底） */
export function getAdapter(platform: string): ChannelAdapter | undefined {
  return ADAPTERS.find((a) => a.descriptor.platform === platform);
}

/** 全渠道自描述（IPC describeAll 下发，驱动渲染层 UI） */
export function describeAll(): ChannelDescriptor[] {
  return ADAPTERS.map((a) => a.descriptor);
}

/** 已注册的平台列表 */
export function listPlatforms(): ChannelPlatform[] {
  return ADAPTERS.map((a) => a.descriptor.platform);
}
