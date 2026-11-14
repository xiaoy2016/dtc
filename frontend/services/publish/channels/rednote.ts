/**
 * 小红书渠道发布操作（RedNote · L3 半自动）
 *
 * 内容形态：图文 / 视频双支持。小红书创作平台标题硬限制 20 字，
 * 发布前本地校验拦截；正文承接完整内容，话题标签建议 3-5 个。
 */
import { parseVideoContent } from '@/components/online-ops/content/content-generation';
import type { ChannelPublishOp, PackageSection } from './types';

/** 小红书创作平台标题字数硬限制 */
export const REDNOTE_TITLE_LIMIT = 20;

export const op: ChannelPublishOp = {
  buildPayload(item) {
    const video = parseVideoContent(item.content ?? '');
    const hasTags = video.tags.trim().length > 0;
    return {
      title: item.title,
      digest: hasTags ? video.tags : undefined,
      contentMd: item.content || undefined,
    };
  },

  validate(item) {
    if (!item.title.trim()) {
      return { ok: false, message: '小红书笔记标题不能为空' };
    }
    if (item.title.length > REDNOTE_TITLE_LIMIT) {
      return {
        ok: false,
        message: `小红书标题不能超过 ${REDNOTE_TITLE_LIMIT} 字（当前 ${item.title.length} 字），请精简标题，完整内容放正文`,
      };
    }
    if (!(item.content ?? '').trim()) {
      return { ok: false, message: '小红书任务还没有笔记内容，请先在内容工作坊生成或编写' };
    }
    return { ok: true };
  },

  guideSections(item): PackageSection[] {
    const video = parseVideoContent(item.content ?? '');
    const sections: PackageSection[] = [];
    if (item.title.length > REDNOTE_TITLE_LIMIT) {
      sections.push({
        key: 'title',
        label: `标题（超 ${REDNOTE_TITLE_LIMIT} 字，建议截取）`,
        content: item.title.slice(0, REDNOTE_TITLE_LIMIT),
      });
      sections.push({
        key: 'fullTitle',
        label: '完整标题（可放正文首行）',
        content: item.title,
      });
    } else {
      sections.push({ key: 'title', label: '标题', content: item.title });
    }
    sections.push({ key: 'body', label: '正文', content: item.content ?? '' });
    if (video.tags) {
      sections.push({ key: 'tags', label: '话题标签', content: video.tags });
    }
    return sections;
  },
};
