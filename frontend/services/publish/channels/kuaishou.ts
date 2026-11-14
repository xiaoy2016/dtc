/**
 * 快手渠道发布操作（Kuaishou · L3 半自动）
 *
 * 内容形态：视频。与抖音同构，差异点：话题标签非强制、标题必填。
 * 拍摄时长校验不做（内容草稿无结构化时长数据源，登记于 dev/doc3 P01）。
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
    if (!item.title.trim()) {
      return { ok: false, message: '快手作品标题不能为空' };
    }
    if (!(item.content ?? '').trim()) {
      return { ok: false, message: '快手任务还没有脚本内容，请先在内容工作坊生成或编写' };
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
    if (draft.tips) {
      sections.push({ key: 'tips', label: '拍摄提示', content: draft.tips });
    }
    return sections;
  },
};
