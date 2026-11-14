import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/** 公域·贴吧评论挖掘（全文搜索结果页）。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const publicTiebaCollector: CommentCollector = {
  platform: 'PublicTieba',
  label: '贴吧',
  sourceType: 'public',
  buildTargetUrls({ url, keyword }) {
    if (url) return [url];
    if (keyword && keyword.trim()) {
      return [
        `https://tieba.baidu.com/f/search/res?ie=utf-8&qw=${encodeURIComponent(keyword.trim())}`,
      ];
    }
    return [];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: ['[class*="thread-item"]', '.s_post', '[class*="result"]'],
      authorSelectors: ['[class*="uname"]', '[class*="author"]', '[class*="user"]'],
      textSelectors: ['[class*="content"]', '[class*="title"]', '[class*="text"]'],
    });
  },
};
