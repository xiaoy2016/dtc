/**
 * 视频号渠道发布操作（WeChatChannels · L3 半自动）
 *
 * 内容形态：视频（钩子 + 分镜口播 + 话题标签）。
 * 视频号当前无个人创作者直投 API：buildPayload 产物用于半自动发布包指引
 * 与未来 API 接入；直投边界由主进程 adapter capabilities 把守。
 */
import { parseVideoContent } from '@/components/online-ops/content/content-generation';
import type { ScheduleItem } from '@/types';
import type { ChannelPublishOp, PackageSection } from './types';

/** 分镜口播合并为发布文案（保持分镜顺序，跳过空镜） */
function voiceoverOf(item: ScheduleItem): string {
  const draft = parseVideoContent(item.content ?? '');
  return draft.shots
    .map((s) => s.voiceover.trim())
    .filter(Boolean)
    .join('\n');
}

export const op: ChannelPublishOp = {
  buildPayload(item) {
    const draft = parseVideoContent(item.content ?? '');
    const desc = [draft.hook, voiceoverOf(item), draft.tags].filter(Boolean).join('\n\n');
    return {
      title: item.title,
      digest: draft.hook || undefined,
      contentMd: desc || item.content || undefined,
    };
  },

  validate(item) {
    if (!(item.content ?? '').trim()) {
      return { ok: false, message: '视频号任务还没有脚本内容，请先在内容工作坊生成或编写' };
    }
    return { ok: true };
  },

  guideSections(item): PackageSection[] {
    const draft = parseVideoContent(item.content ?? '');
    const sections: PackageSection[] = [{ key: 'title', label: '作品标题', content: item.title }];
    if (draft.hook) {
      sections.push({ key: 'hook', label: '开头钩子', content: draft.hook });
    }
    const voiceover = voiceoverOf(item);
    if (voiceover) {
      sections.push({ key: 'voiceover', label: '口播文案', content: voiceover });
    }
    if (draft.tags) {
      sections.push({ key: 'tags', label: '话题标签', content: draft.tags });
    }
    if (draft.tips) {
      sections.push({ key: 'tips', label: '拍摄提示', content: draft.tips });
    }
    return sections;
  },
};
