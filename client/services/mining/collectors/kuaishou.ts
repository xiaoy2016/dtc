import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/**
 * 快手评论采集器（创作者平台 · 评论管理）。
 * TODO-SELECTOR：行结构需真实环境校准（悬置 ISS-A04-03）。
 */
export const kuaishouCollector: CommentCollector = {
  platform: 'Kuaishou',
  label: '快手',
  sourceType: 'owned',
  buildTargetUrls({ url }) {
    // TODO-SELECTOR: 评论管理页 URL 以创作者平台实际路由为准
    return [url ?? 'https://cp.kuaishou.com/article/manage/comment'];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="comment-item"]',
        '[class*="commentItem"]',
        'table tbody tr',
      ],
      authorSelectors: ['[class*="author"]', '[class*="user"]', 'td:nth-child(1)'],
      textSelectors: ['[class*="content"]', '[class*="text"]', 'td:nth-child(2)'],
    });
  },
};
