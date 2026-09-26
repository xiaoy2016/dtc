// @vitest-environment jsdom
/**
 * T-00-026 fixtures 提取基线：jsdom 中执行 buildExtractScript 产出脚本，
 * 记录各站 fixture 的召回/结构基线。V3 WP-06（MediaExtractScript）改造后更新。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './helpers/mock-electron';
import { buildExtractScript } from '../../electron/services/b2b';

const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

function loadFixture(name: string): string {
  return readFileSync(path.join(fixtureDir, name), 'utf8');
}

function runScript(script: string): unknown {
  // buildExtractScript 产出 IIFE 字符串；jsdom 环境下 document/location 可用
  // eslint-disable-next-line no-new-func
  return new Function(`return (${script})`)();
}

const baseSrc = (type: 'media' | 'bid' | 'recruit' | 'gongshang' | 'b2b', url: string) => ({
  id: 'src_test', name: 'test', type, url,
  listSelector: '', titleSelector: '', companySelector: '', regionSelector: '',
  enabled: true, createdAt: '',
});

interface Extracted { title: string; url: string; company: string; region: string }

describe('fixtures 提取基线（类型兜底选择器）', () => {
  beforeAll(() => {
    // jsdom 不实现 innerText（布局相关属性），提取脚本全量依赖它 —— 测试环境 polyfill：
    // 用 textContent 近似（无布局换行差异，\s+ 归一后等价）
    Object.defineProperty(globalThis.HTMLElement.prototype, 'innerText', {
      get(this: HTMLElement) { return this.textContent ?? ''; },
      configurable: true,
    });
  });

  it('百度 fixture 基线（缺陷记录）：media 兜底选择器在百度结果结构上零召回', () => {
    document.body.innerHTML = loadFixture('baidu-search.html');
    const out = runScript(buildExtractScript(baseSrc('media', 'https://www.baidu.com/'))) as Extracted[];
    // 现状：兜底 'a[class] div, [class*="item"], [class*="card"], li' 与百度结果 DOM（.result c-container）零交集
    // —— 真机「百度提取 0 条」的 fixture 复现（N1/N5）。V3 WP-06/WP-10 改造后翻转本断言。
    expect(out.length).toBe(0);
  });

  it('政采网 fixture：bid 选择器命中表格行 ≥5 条', () => {
    document.body.innerHTML = loadFixture('ccgp-list.html');
    const out = runScript(buildExtractScript(baseSrc('bid', 'https://www.ccgp.gov.cn/'))) as Extracted[];
    expect(out.length).toBeGreaterThanOrEqual(5);
    expect(out.some((e) => e.title.includes('采购公告'))).toBe(true);
  });

  it('BOSS fixture：recruit 选择器召回 ≥4 条，公司名可见', () => {
    document.body.innerHTML = loadFixture('zhipin-list.html');
    const out = runScript(buildExtractScript(baseSrc('recruit', 'https://www.zhipin.com/'))) as Extracted[];
    expect(out.length).toBeGreaterThanOrEqual(4);
    expect(out.some((e) => e.title.includes('机械工程师') || e.title.includes('东莞市华信五金制品有限公司'))).toBe(true);
  });

  it('1688 fixture：b2b 选择器召回 ≥4 条（[class*="offer"] div[data-type] 通路）', () => {
    document.body.innerHTML = loadFixture('1688-list.html');
    const out = runScript(buildExtractScript(baseSrc('b2b', 'https://s.1688.com/'))) as Extracted[];
    expect(out.length).toBeGreaterThanOrEqual(4);
    expect(out.some((e) => e.title.includes('精密加工定制'))).toBe(true);
  });

  it('企查查 fixture 基线（缺陷记录）：gongshang 兜底选择器在企查查结构上零召回', () => {
    document.body.innerHTML = loadFixture('qcc-search.html');
    const out = runScript(buildExtractScript(baseSrc('gongshang', 'https://www.qcc.com/'))) as Extracted[];
    // 现状：兜底 '.company-item, [class*="company"] li, [class*="list"] li' 与 .sv-search-item 结构零交集
    // —— V3 WP-10 企查查适配器（T-10-086/087）改造后翻转本断言。
    expect(out.length).toBe(0);
  });

  it('抖音搜索 fixture：media 兜底经 [class*="card"] 通路召回，含搜索词', () => {
    document.body.innerHTML = loadFixture('douyin-search.html');
    const out = runScript(buildExtractScript(baseSrc('media', 'https://www.douyin.com/'))) as Extracted[];
    expect(out.length).toBeGreaterThan(0);
    expect(out.some((e) => e.title.includes('精密加工'))).toBe(true);
  });

  it('登录墙 fixture：无列表结构 → 0 条（登录墙页无内容可提取）', () => {
    document.body.innerHTML = loadFixture('login-wall-douyin.html');
    const out = runScript(buildExtractScript(baseSrc('media', 'https://www.douyin.com/'))) as Extracted[];
    expect(out.length).toBe(0);
  });
});
