import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/**
 * 小红书评论采集器（创作者中心 · 评论管理）。
 * TODO-SELECTOR：行结构需真实环境校准（悬置 ISS-A04-03）。
 */
export const rednoteCollector: CommentCollector = {
  platform: 'RedNote',
  label: '小红书',
  sourceType: 'owned',
  buildTargetUrls({ url }) {
    // TODO-SELECTOR: 评论管理页 URL 以创作者中心实际路由为准
    return [url ?? 'https://creator.xiaohongshu.com/publish/publish'];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="comment-item"]',
        '[class*="commentItem"]',
        '[class*="interaction-item"]',
      ],
      authorSelectors: ['[class*="author"]', '[class*="name"]', '.name'],
      textSelectors: ['[class*="content"]', '[class*="desc"]', '.content'],
    });
  },
};
