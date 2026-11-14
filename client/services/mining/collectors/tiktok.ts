import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/**
 * 抖音评论采集器（创作者中心 · 评论管理页）。
 * TODO-SELECTOR：评论管理页行结构需真实环境校准（悬置 ISS-A04-03）。
 */
export const tiktokCollector: CommentCollector = {
  platform: 'TikTok',
  label: '抖音',
  sourceType: 'owned',
  buildTargetUrls({ url }) {
    // TODO-SELECTOR: 评论管理页 URL 以创作者中心实际路由为准
    return [url ?? 'https://creator.douyin.com/creator-magic/comment/manage'];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="commentItem"]',
        '[class*="comment-item"]',
        '[data-e2e="comment-item"]',
      ],
      authorSelectors: ['[class*="author"]', '[class*="nickname"]', '[class*="name"]'],
      textSelectors: ['[class*="content"]', '[class*="text"]', 'p'],
    });
  },
};
