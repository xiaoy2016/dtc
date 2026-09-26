// @vitest-environment jsdom
/**
 * WP-05 T-05-030..034（fixtures 通路）：jsdom 中执行 GUEST_TEXT_SCRIPT_V2，
 * 再经 buildPageDigest 组装——端到端验证「页面 → 分块 → 全量 digest」链路。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './helpers/mock-electron';
import { GUEST_TEXT_SCRIPT_V2, type GuestTextV2 } from '../../electron/services/b2b/guest-scripts';
import { buildPageDigest } from '../../electron/services/b2b/reader/digest-builder';
import { addDigestToPool, poolToDigestText } from '../../electron/services/b2b/reader/pool';

const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

function loadFixture(name: string): string {
  return readFileSync(path.join(fixtureDir, name), 'utf8');
}

function runScript(script: string): unknown {
  // eslint-disable-next-line no-new-func
  return new Function(`return (${script})`)();
}

beforeAll(() => {
  // jsdom 无 innerText（布局属性），与 V2 脚本同样依赖 —— 沿用 polyfill
  Object.defineProperty(globalThis.HTMLElement.prototype, 'innerText', {
    get(this: HTMLElement) { return this.textContent ?? ''; },
    configurable: true,
  });
});

describe('GUEST_TEXT_SCRIPT_V2 → buildPageDigest 端到端', () => {
  it('百度 fixture：blocks 含结果标题与摘要，digest 命中关键词', () => {
    document.body.innerHTML = loadFixture('baidu-search.html');
    const raw = runScript(GUEST_TEXT_SCRIPT_V2) as GuestTextV2;
    expect(raw.url).toBeTruthy();
    expect(raw.headings.length).toBeGreaterThan(0);
    expect(raw.blocks.some((b) => b.includes('华信机械制造有限公司'))).toBe(true);
    const d = buildPageDigest({
      url: 'https://www.baidu.com/s?wd=机械制造',
      title: raw.title,
      headings: raw.headings,
      blocks: raw.blocks,
      lists: raw.lists,
      comments: raw.comments,
      keywords: ['机械制造', '精密加工'],
      siteKey: 'baidu.com',
    });
    expect(d.keywordsHit.length).toBeGreaterThan(0);
    expect(d.entities.companies.length).toBeGreaterThan(0);
  });

  it('抖音评论 fixture：comments 通道提取评论（含公司名线索行）', () => {
    document.body.innerHTML = loadFixture('douyin-comments.html');
    const raw = runScript(GUEST_TEXT_SCRIPT_V2) as GuestTextV2;
    const all = [...raw.comments, ...raw.blocks];
    expect(all.some((t) => t.includes('信达精密制品有限公司'))).toBe(true);
    const d = buildPageDigest({
      url: 'https://www.douyin.com/video/x',
      title: raw.title,
      headings: raw.headings,
      blocks: raw.blocks,
      lists: raw.lists,
      comments: raw.comments,
      keywords: ['精密加工'],
      siteKey: 'douyin.com',
    });
    expect(d.blocks.some((b) => b.includes('精密'))).toBe(true);
  });

  it('1688 fixture：lists 通道 + 公司名实体', () => {
    document.body.innerHTML = loadFixture('1688-list.html');
    const raw = runScript(GUEST_TEXT_SCRIPT_V2) as GuestTextV2;
    const all = [...raw.blocks, ...raw.lists];
    expect(all.some((t) => t.includes('华信五金制品有限公司'))).toBe(true);
    const d = buildPageDigest({
      url: 'https://s.1688.com/selloffer/offer_search.htm?keywords=精密加工',
      title: raw.title,
      headings: raw.headings,
      blocks: raw.blocks,
      lists: raw.lists,
      comments: raw.comments,
      keywords: ['精密加工'],
      siteKey: '1688.com',
    });
    expect(d.entities.companies.length).toBeGreaterThan(0);
  });

  it('登录墙 fixture：空内容 → digest blocks 极少（empty-page 语义）', () => {
    document.body.innerHTML = loadFixture('login-wall-douyin.html');
    const raw = runScript(GUEST_TEXT_SCRIPT_V2) as GuestTextV2;
    const d = buildPageDigest({
      url: 'https://www.douyin.com/passport',
      title: raw.title,
      headings: raw.headings,
      blocks: raw.blocks,
      lists: raw.lists,
      comments: raw.comments,
      keywords: ['机械'],
    });
    expect(d.blocks.length).toBeLessThanOrEqual(2);
  });

  it('digest → 池 → AI digest 文本 全链', () => {
    document.body.innerHTML = loadFixture('baidu-search.html');
    const raw = runScript(GUEST_TEXT_SCRIPT_V2) as GuestTextV2;
    const d = buildPageDigest({
      url: 'https://www.baidu.com/s?wd=机械',
      title: raw.title, headings: raw.headings, blocks: raw.blocks,
      lists: raw.lists, comments: raw.comments, keywords: ['机械制造'],
    });
    const pool = new Map();
    addDigestToPool(pool, d);
    const text = poolToDigestText(pool, 80);
    expect(text).toContain('[https://www.baidu.com');
    expect(text.split('\n').length).toBeGreaterThan(0);
  });
});
