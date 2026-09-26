/**
 * T-00-035/036 基线单测：extractJsonObject（N6 截断基线）/ guessSourceType（N7 误判基线）
 */
import { describe, it, expect } from 'vitest';
import './helpers/mock-electron';
import { extractJsonObject, guessSourceType } from '../../electron/services/b2b';

describe('extractJsonObject 当前行为基线', () => {
  it('标准 JSON 与代码围栏', () => {
    expect(extractJsonObject('{"leads":[]}')).toEqual({ leads: [] });
    expect(extractJsonObject('```json\n{"leads":[]}\n```')).toEqual({ leads: [] });
  });

  it('容忍前后缀文本', () => {
    expect(extractJsonObject('结果如下：{"a":1} 以上。')).toEqual({ a: 1 });
  });

  it('N6 基线：截断 JSON 返回 null（整轮 AI 结果作废）', () => {
    expect(extractJsonObject('{"leads":[{"company":"华信"}')).toBeNull();
  });
});

describe('guessSourceType 当前行为基线', () => {
  it('结构化站点判定正确', () => {
    expect(guessSourceType('https://www.ccgp.gov.cn/search/cr/')).toBe('bid');
    expect(guessSourceType('https://bulletin.cebpubservice.com/')).toBe('bid');
    expect(guessSourceType('https://www.zhipin.com/web/geek/job?query=x')).toBe('recruit');
    expect(guessSourceType('https://www.qcc.com/web/search?key=x')).toBe('gongshang');
  });

  it('N7 基线：1688 被误判为 media（V3 T-07-01 修复目标：b2b）', () => {
    expect(guessSourceType('https://s.1688.com/selloffer/offer_search.htm?keywords=机械')).toBe('media');
  });

  it('搜索引擎归 media（符合预期）', () => {
    expect(guessSourceType('https://www.baidu.com/s?wd=x')).toBe('media');
    expect(guessSourceType('https://www.bing.com/search?q=x')).toBe('media');
  });
});
