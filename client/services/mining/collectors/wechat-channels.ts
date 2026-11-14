import type { CommentCollector } from './types';
import { buildRowExtractScript } from './types';

/**
 * 视频号评论采集器（视频号助手 · 互动/评论管理）。
 * TODO-SELECTOR：行结构需真实环境校准（悬置 ISS-A04-03）。
 */
export const wechatChannelsCollector: CommentCollector = {
  platform: 'WeChatChannels',
  label: '视频号',
  sourceType: 'owned',
  buildTargetUrls({ url }) {
    // TODO-SELECTOR: 互动管理页 URL 以视频号助手实际路由为准
    return [url ?? 'https://channels.weixin.qq.com/platform/interact'];
  },
  parseScript() {
    return buildRowExtractScript({
      rowSelectors: [
        '[class*="comment-item"]',
        '[class*="comment_item"]',
        '[class*="interact-item"]',
      ],
      authorSelectors: ['[class*="nickname"]', '[class*="name"]', '[class*="author"]'],
      textSelectors: ['[class*="content"]', '[class*="text"]', 'p'],
    });
  },
};
