import type { Engager } from './types';
import { buildInputSubmitScript } from './types';

/** 抖音评论回复/私信执行器。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const tiktokEngager: Engager = {
  platform: 'TikTok',
  label: '抖音',
  fillReplyScript(text) {
    return buildInputSubmitScript(
      ['[class*="reply"] textarea', '[class*="reply"] input[type="text"]', '[contenteditable="true"]'],
      ['[class*="btn"]:not([disabled])', 'button[type="submit"]'],
      text
    );
  },
  sendDmScript(text) {
    return buildInputSubmitScript(
      ['[class*="im"] textarea', '[class*="chat"] textarea', '[contenteditable="true"]'],
      ['[class*="send"]:not([disabled])', 'button[class*="submit"]'],
      text
    );
  },
};
