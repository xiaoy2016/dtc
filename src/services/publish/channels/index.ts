/**
 * 渠道发布操作注册表 —— 一个渠道一个文件 + 注册一行（v0.3 P01）
 *
 * 新增渠道 = 渠道文件一个 + OPS 注册一行，编排层零改动。
 * 编排层（publish-flow / PublishModal）只经 getChannelOp 分发，零平台硬编码。
 */
import type {
  ChannelPlatform,
  ChannelPublishPayload,
} from '../../../../electron/shared/contract';
import type { ScheduleItem } from '@/types';
import {
  parseArticleContent,
  parseVideoContent,
} from '@/components/online-ops/content/content-generation';
import { getContentKind } from '@/components/online-ops/content/types';
import * as officialAccount from './official-account';
import * as wechatChannels from './wechat-channels';
import * as tiktok from './tiktok';
import * as kuaishou from './kuaishou';
import * as rednote from './rednote';
import type { ChannelPublishOp, ChannelValidateResult, PackageSection } from './types';

const OPS: Record<ChannelPlatform, ChannelPublishOp> = {
  OfficialAccount: officialAccount.op,
  WeChatChannels: wechatChannels.op,
  TikTok: tiktok.op,
  Kuaishou: kuaishou.op,
  RedNote: rednote.op,
};

/** 取渠道发布操作（ChannelPlatform 全量已注册，类型层保证穷尽） */
export function getChannelOp(platform: ChannelPlatform): ChannelPublishOp {
  return OPS[platform];
}

/** 发布前置本地校验 */
export function validateForPublish(
  item: ScheduleItem,
  platform: ChannelPlatform
): ChannelValidateResult {
  return OPS[platform].validate(item);
}

/**
 * 通用发布包分区回落实现（渠道未声明 guideSections / 平台未注册时使用），
 * 与 v0.2 publish-flow.buildPackageSections 行为等价。
 */
export function genericGuideSections(item: ScheduleItem): PackageSection[] {
  const kind = getContentKind(item);
  if (kind === 'article') {
    const draft = parseArticleContent(item.content ?? '');
    const sections: PackageSection[] = [{ key: 'title', label: '标题', content: item.title }];
    if (draft.summary) {
      sections.push({ key: 'summary', label: '摘要', content: draft.summary });
    }
    if (draft.body) {
      sections.push({ key: 'body', label: '正文', content: draft.body });
    }
    return sections;
  }
  const draft = parseVideoContent(item.content ?? '');
  const sections: PackageSection[] = [{ key: 'title', label: '作品标题', content: item.title }];
  if (draft.hook) {
    sections.push({ key: 'hook', label: '开头钩子', content: draft.hook });
  }
  if (draft.tags) {
    sections.push({ key: 'tags', label: '话题标签', content: draft.tags });
  }
  return sections;
}

/** 通用图文直投载荷（未注册平台的兜底，与 v0.2 公众号实现等价） */
export function buildGenericPayload(item: ScheduleItem): ChannelPublishPayload {
  const draft = parseArticleContent(item.content ?? '');
  return {
    title: item.title,
    digest: draft.summary || undefined,
    contentMd: draft.body || item.content || undefined,
  };
}

export type { ChannelPublishOp, ChannelValidateResult, PackageSection } from './types';
