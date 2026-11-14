import type { Engager } from './types';
import { buildInputSubmitScript } from './types';

/** 小红书评论回复/私信执行器。TODO-SELECTOR：需真实环境校准（悬置 ISS-A04-03）。 */
export const rednoteEngager: Engager = {
  platform: 'RedNote',
  label: '小红书',
  fillReplyScript(text) {
    return buildInputSubmitScript(
      ['#content-textarea', '[class*="reply"] textarea', '[contenteditable="true"]'],
      ['[class*="submit"]:not([disabled])', '.submit-btn'],
      text
    );
  },
  sendDmScript(text) {
    return buildInputSubmitScript(
      ['#content-textarea', '[class*="chat"] textarea', '[contenteditable="true"]'],
      ['[class*="send"]:not([disabled])'],
      text
    );
  },
};
