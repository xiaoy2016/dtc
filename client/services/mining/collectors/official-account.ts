import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/**
 * 公众号评论采集器（微信公众平台 · 留言管理页）。
 * 说明：公众号留言有官方 API（需认证服务号），API 直查为悬置项 ISS-A04-02；
 * 本采集器为会话内解析兜底。TODO-SELECTOR：留言页结构需真实环境校准。
 */
export const officialAccountCollector: CommentCollector = {
  platform: 'OfficialAccount',
  label: '公众号',
  sourceType: 'owned',
  buildTargetUrls({ url }) {
    // TODO-SELECTOR: 留言管理页 URL 以公众平台实际路由为准
    return [url ?? 'https://mp.weixin.qq.com/'];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="comment_item"]',
        '[class*="comment-item"]',
        '.weui-desktop-msg__content',
      ],
      authorSelectors: ['[class*="nickname"]', '[class*="name"]', '.nickname'],
      textSelectors: ['[class*="content"]', '[class*="text"]', 'p'],
    });
  },
};
