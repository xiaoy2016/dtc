/**
 * 公众号渠道发布操作（OfficialAccount · L1 直投）
 *
 * 行为基线：buildPayload 与 v0.2 publish-flow.ts 的 buildPublishPayload 逐字段等价
 * （dev/doc3 ISS-P05-02 冒烟红线）：title / digest(摘要) / contentMd(markdown 正文)。
 */
import { parseArticleContent } from '@/components/online-ops/content/content-generation';
import type { ChannelPublishOp, PackageSection } from './types';

export const op: ChannelPublishOp = {
  buildPayload(item) {
    const draft = parseArticleContent(item.content ?? '');
    return {
      title: item.title,
      digest: draft.summary || undefined,
      contentMd: draft.body || item.content || undefined,
      coverPath: draft.coverPath || undefined,
    };
  },

  validate(item) {
    const draft = parseArticleContent(item.content ?? '');
    if (!draft.coverPath.trim()) {
      return { ok: false, message: '请先选择封面图（公众号图文必须有封面）' };
    }
    if (!draft.body.trim() && !(item.content ?? '').trim()) {
      return { ok: false, message: '公众号文章还没有正文，请先在内容工作坊生成或编写' };
    }
    return { ok: true };
  },

  guideSections(item): PackageSection[] {
    const draft = parseArticleContent(item.content ?? '');
    const sections: PackageSection[] = [{ key: 'title', label: '标题', content: item.title }];
    if (draft.coverPath) {
      sections.push({ key: 'cover', label: '封面图', content: draft.coverPath.split(/[/\\]/).pop() ?? draft.coverPath });
    }
    if (draft.summary) {
      sections.push({ key: 'summary', label: '摘要', content: draft.summary });
    }
    if (draft.body) {
      sections.push({ key: 'body', label: '正文', content: draft.body });
    }
    return sections;
  },
};
