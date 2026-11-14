import type { Engager } from './types';
import { buildInputSubmitScript } from './types';

/** 视频号评论回复/私信执行器。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const wechatChannelsEngager: Engager = {
  platform: 'WeChatChannels',
  label: '视频号',
  fillReplyScript(text) {
    return buildInputSubmitScript(
      ['[class*="comment"] textarea', '[contenteditable="true"]', 'textarea'],
      ['[class*="btn"]:not([disabled])', 'button[class*="send"]'],
      text
    );
  },
  sendDmScript(text) {
    return buildInputSubmitScript(
      ['[class*="im"] textarea', '[contenteditable="true"]', 'textarea'],
      ['[class*="send"]:not([disabled])'],
      text
    );
  },
};
