/**
 * 渠道适配器装配契约 —— 投放模块的核心抽象
 *
 * 装配式设计（doc/plan 见投放规划）：
 * - 每个渠道是一个自描述插件（adapter），descriptor 是渠道知识的唯一事实来源
 * - 注册表（registry.ts）负责装配：新增渠道 = 加一个 adapter 文件 + 注册一行
 * - 发布管道（pipeline.ts）统一调用语义：状态回写 / 异常兜底 / 耗时日志
 *
 * 渲染层 UI 全部由 IPC 下发的 descriptor 驱动，不出现平台名硬编码。
 */
import type {
  ChannelAccountMode,
  ChannelDescriptor,
  ChannelPlatform,
  ChannelPublishPayload,
  ChannelPublishResult,
  ChannelTestResult,
} from '../../../shared/contract';

/** 校验结果：本地校验，不含网络请求 */
export interface ValidateResult {
  ok: boolean;
  message?: string;
}

/**
 * 渠道适配器接口。
 *
 * - descriptor：自描述（分级 / 能力 / 凭证 schema / 半自动指引）
 * - validateCredentials：保存前的本地校验（必填字段等）
 * - testConnection：连接测试；L1 走平台 API，L2/L3 只做本地校验
 * - publish：直投发布（仅 capabilities.apiPublish 的渠道实现）
 */
export interface ChannelAdapter {
  readonly descriptor: ChannelDescriptor;

  /** 可选投放模式（默认取 descriptor.modes） */
  modes(): ChannelAccountMode[];

  validateCredentials(creds: Record<string, string>): ValidateResult;

  testConnection(accountId: string): Promise<ChannelTestResult>;

  publish?(
    accountId: string,
    payload: ChannelPublishPayload
  ): Promise<ChannelPublishResult>;
}

/** 半自动渠道（L3 / L2 降级）通用实现的入参 */
export interface SemiautoAdapterInput {
  descriptor: ChannelDescriptor;
}

export type { ChannelDescriptor, ChannelPlatform };
