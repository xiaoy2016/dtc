import type { CommentCollector } from './types';
import { buildRowExtractScript, buildDefaultScrollScript } from './types';

/** 公域·小红书评论挖掘（搜索页 → 笔记详情下钻）。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const publicRedNoteCollector: CommentCollector = {
  platform: 'PublicRedNote',
  label: '小红书',
  sourceType: 'public',
  maxDrillTargets: 6,

  buildTargetUrls({ url, keyword }) {
    if (url) return [url];
    if (keyword && keyword.trim()) {
      return [`https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword.trim())}`];
    }
    return [];
  },

  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        // 笔记详情页评论 + 搜索页卡片
        '[class*="comment-item"]',
        '[class*="CommentItem"]',
        'section[class*="note-item"]',
        '[class*="search-result"] section',
      ],
      authorSelectors: ['[class*="author"]', '[class*="name"]'],
      textSelectors: ['[class*="content"]', '[class*="desc"]', '[class*="title"]'],
    });
  },

  scrollScript(_url: string, stepPx: number) {
    return buildDefaultScrollScript(['[class*="comment"] [class*="list"]', '[class*="CommentList"]'], stepPx);
  },

  extractLinksScript() {
    return `(() => {
      const urls = [];
      document.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"], a[href*="/search_result/"]').forEach((a) => {
        const href = a.href || '';
        if (href.startsWith('http')) urls.push(href.split('?')[0]);
      });
      return [...new Set(urls)].slice(0, 12);
    })()`;
  },
};
