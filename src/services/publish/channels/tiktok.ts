/**
 * 抖音渠道发布操作（TikTok · L3 半自动）
 *
 * 内容形态：视频。抖音话题标签是流量分发的主要入口，发布前强制校验。
 */
import { parseVideoContent } from '@/components/online-ops/content/content-generation';
import type { ChannelPublishOp, PackageSection } from './types';

/** 分镜口播合并为发布文案 */
function voiceoverOf(content: string): string {
  const draft = parseVideoContent(content);
  return draft.shots
    .map((s) => s.voiceover.trim())
    .filter(Boolean)
    .join('\n');
}

export const op: ChannelPublishOp = {
  buildPayload(item) {
    const draft = parseVideoContent(item.content ?? '');
    const desc = [draft.hook, voiceoverOf(item.content ?? ''), draft.tags]
      .filter(Boolean)
      .join('\n\n');
    return {
      title: item.title,
      digest: draft.hook || undefined,
      contentMd: desc || item.content || undefined,
    };
  },

  validate(item) {
    const draft = parseVideoContent(item.content ?? '');
    if (!(item.content ?? '').trim()) {
      return { ok: false, message: '抖音任务还没有脚本内容，请先在内容工作坊生成或编写' };
    }
    if (!draft.tags.trim()) {
      return { ok: false, message: '抖音发布强依赖话题标签，请先在脚本中补充【话题标签】' };
    }
    return { ok: true };
  },

  guideSections(item): PackageSection[] {
    const draft = parseVideoContent(item.content ?? '');
    const sections: PackageSection[] = [{ key: 'title', label: '作品标题', content: item.title }];
    if (draft.hook) {
      sections.push({ key: 'hook', label: '开头钩子', content: draft.hook });
    }
    const voiceover = voiceoverOf(item.content ?? '');
    if (voiceover) {
      sections.push({ key: 'voiceover', label: '口播文案', content: voiceover });
    }
    if (draft.tags) {
      sections.push({ key: 'tags', label: '话题标签', content: draft.tags });
    }
    return sections;
  },
};
