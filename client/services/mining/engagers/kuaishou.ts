import type { Engager } from './types';
import { buildInputSubmitScript } from './types';

/** 快手评论回复/私信执行器。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const kuaishouEngager: Engager = {
  platform: 'Kuaishou',
  label: '快手',
  fillReplyScript(text) {
    return buildInputSubmitScript(
      ['[class*="reply"] textarea', '[class*="comment"] textarea', '[contenteditable="true"]'],
      ['[class*="submit"]:not([disabled])', 'button[type="submit"]'],
      text
    );
  },
  sendDmScript(text) {
    return buildInputSubmitScript(
      ['[class*="im"] textarea', '[class*="chat"] textarea', '[contenteditable="true"]'],
      ['[class*="send"]:not([disabled])'],
      text
    );
  },
};
