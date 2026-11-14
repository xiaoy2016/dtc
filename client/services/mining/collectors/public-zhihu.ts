import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/** 公域·知乎评论挖掘（内容搜索页）。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const publicZhihuCollector: CommentCollector = {
  platform: 'PublicZhihu',
  label: '知乎',
  sourceType: 'public',
  buildTargetUrls({ url, keyword }) {
    if (url) return [url];
    if (keyword && keyword.trim()) {
      return [`https://www.zhihu.com/search?type=content&q=${encodeURIComponent(keyword.trim())}`];
    }
    return [];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="SearchResult"] [class*="Card"]',
        '[class*="SearchItem"]',
        '[class*="result-op"]',
      ],
      authorSelectors: [
        '[class*="AuthorInfo"] [class*="name"]',
        '[class*="author"]',
        '[class*="user-name"]',
      ],
      textSelectors: [
        '[class*="RichText"]',
        '[class*="ContentItem-title"]',
        '[class*="content"]',
        'h2',
        'h3',
      ],
    });
  },
};
