/**
 * 渠道发布操作 —— 类型契约（v0.3 P01）
 *
 * 一个渠道一个独立文件（official-account.ts / wechat-channels.ts / tiktok.ts /
 * kuaishou.ts / rednote.ts），经 index.ts 注册表装配；编排层只经 getChannelOp()
 * 分发，零平台硬编码（grep 审计见 dev/doc3/01-公共约束§五）。
 */
import type { ChannelPublishPayload } from '../../../../electron/shared/contract';
import type { ScheduleItem } from '@/types';

/** 渠道操作文件统一的本地校验结果（不发请求、不碰 bridge） */
export interface ChannelValidateResult {
  ok: boolean;
  message?: string;
}

/** 半自动发布包分区（原 publish-flow 的 PackageSection 归位于此） */
export interface PackageSection {
  key: string;
  label: string;
  content: string;
}

/**
 * 渠道发布操作三件套（渠道差异唯一容身处）：
 * - buildPayload：渠道定制直投载荷（标题限长 / 摘要 / 话题标签 / 正文形态）；
 * - validate：发布前置本地校验（缺正文 / 超限 / 形态不符即拦截）；
 * - guideSections：半自动发布包分区；缺省由注册表回落通用实现。
 */
export interface ChannelPublishOp {
  buildPayload(item: ScheduleItem): ChannelPublishPayload;
  validate(item: ScheduleItem): ChannelValidateResult;
  guideSections?(item: ScheduleItem): PackageSection[];
}
