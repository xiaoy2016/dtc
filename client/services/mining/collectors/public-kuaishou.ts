import type { CommentCollector } from './types';
import { buildRowExtractScript, buildDefaultScrollScript } from './types';

/** 公域·快手评论挖掘（搜索页 → 视频详情下钻）。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const publicKuaishouCollector: CommentCollector = {
  platform: 'PublicKuaishou',
  label: '快手',
  sourceType: 'public',
  maxDrillTargets: 6,

  buildTargetUrls({ url, keyword }) {
    if (url) return [url];
    if (keyword && keyword.trim()) {
      return [`https://www.kuaishou.com/search/video?searchKey=${encodeURIComponent(keyword.trim())}`];
    }
    return [];
  },

  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[data-e2e="comment-item"]',
        '[class*="comment-item"]',
        '[class*="video-item"]',
        '[class*="card"]',
      ],
      authorSelectors: ['[class*="author"]', '[class*="name"]'],
      textSelectors: ['[class*="content"]', '[class*="title"]', '[class*="desc"]', 'p'],
    });
  },

  scrollScript(_url: string, stepPx: number) {
    return buildDefaultScrollScript(['[class*="comment"] [class*="list"]'], stepPx);
  },

  extractLinksScript() {
    return `(() => {
      const urls = [];
      document.querySelectorAll('a[href*="/short-video/"], a[href*="/fw/photo/"]').forEach((a) => {
        const href = a.href || '';
        if (href.startsWith('http')) urls.push(href.split('?')[0]);
      });
      return [...new Set(urls)].slice(0, 12);
    })()`;
  },
};
