/**
 * 获客执行台 · 巡航脚本单元测试（Node 直跑：node test/获客执行台/mining-scripts.test.mjs）
 *
 * 从 TS 源码中提取页面注入脚本模板，用最小 DOM 桩执行，覆盖：
 * 1. 验证码/登录墙检测 —— 可见性确认（隐藏组件误报回归）、文案双确认、强特征命中
 * 2. 抖音链接抽取 —— 绝对 href 保留（自检服务器本地链接不入 douyin 域）、modal_id 仅 douyin 域转换、卡片 HTML 兜底
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 从 TS 源码中按函数锚点提取第一个 `return \`...\`` 模板字符串 */
function extractTplScript(file, anchor) {
  const src = readFileSync(file, 'utf-8');
  const at = src.indexOf(anchor);
  assert.ok(at >= 0, `源码中找不到锚点：${anchor}`);
  const start = src.indexOf('return `', at);
  assert.ok(start >= 0, `锚点后找不到 return 模板：${anchor}`);
  const end = src.indexOf('`;', start);
  assert.ok(end > start, '模板字符串未闭合');
  // TS 模板字面量里的 `\\` 会被编译为一层 `\`，测试直接读源码需还原同一层转义
  return src.slice(start + 'return `'.length, end).replace(/\\\\/g, '\\');
}

const cruiseSrc = path.join(ROOT, 'electron/services/mining/cruise.ts');
const douyinSrc = path.join(ROOT, 'electron/services/mining/collectors/public-douyin.ts');
const detectScript = extractTplScript(cruiseSrc, 'function buildCaptchaDetectScript');
const extractScript = extractTplScript(douyinSrc, 'extractLinksScript()');

/* ---------------- DOM 桩 ---------------- */

function makeEl({ rect = { width: 400, height: 300 } } = {}) {
  return { getBoundingClientRect: () => rect };
}

function runDetect({ text = '', loginEl = null, capEl = null, host = 'www.douyin.com' }) {
  const doc = {
    body: { innerText: text },
    querySelector: (sel) => {
      if (/login/i.test(sel)) return loginEl;
      if (/captcha|verify|secsdk|slider/i.test(sel)) return capEl;
      return null;
    },
    querySelectorAll: () => [],
  };
  const getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  const fn = new Function('document', 'window', 'getComputedStyle', 'location', `return ${detectScript}`);
  return fn(doc, { scrollBy: () => {}, innerHeight: 800 }, getComputedStyle, { host });
}

function runExtract({ anchors = [], cards = [], host = 'www.douyin.com' }) {
  const doc = {
    body: { innerText: '' },
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes('a[')) {
        if (sel.includes('modal_id=')) return anchors.filter((a) => a.href.includes('modal_id='));
        // 模拟 CSS 属性选择器：href 含 /video/ 或 /note/
        return anchors.filter((a) => a.href.includes('/video/') || a.href.includes('/note/'));
      }
      if (sel.includes('data-e2e') || sel.includes('search-result-card')) return cards;
      return [];
    },
  };
  const getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  const fn = new Function('document', 'window', 'getComputedStyle', 'location', `return ${extractScript}`);
  return fn(doc, { scrollBy: () => {}, innerHeight: 800 }, getComputedStyle, { host, origin: `http://${host}` });
}

/* ---------------- 用例 ---------------- */

let passed = 0;
function t(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

console.log('验证码/登录墙检测：');
t('可见验证码容器 + 强文案 → 命中 captcha', () => {
  const r = runDetect({ text: '安全验证：拖动下方滑块完成拼图', capEl: makeEl() });
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'captcha');
});
t('验证码容器隐藏（已登录常驻组件）→ 不误报', () => {
  const r = runDetect({ text: '', capEl: makeEl({ rect: { width: 0, height: 0 } }) });
  assert.equal(r.hit, false);
});
t('登录面板隐藏 + 登录文案（已登录误报场景）→ 不误报', () => {
  const r = runDetect({ text: '扫码登录 验证码登录', loginEl: makeEl({ rect: { width: 0, height: 0 } }) });
  assert.equal(r.hit, false);
});
t('可见登录面板 + 登录文案 → 命中 login', () => {
  const r = runDetect({ text: '扫码登录后查看', loginEl: makeEl() });
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'login');
});
t('强验证文案（无 DOM）→ 命中 captcha', () => {
  const r = runDetect({ text: '请完成拼图，按下拼图并拖动' });
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'captcha');
});
t('普通页面（含"装修"等词）→ 不命中', () => {
  const r = runDetect({ text: '佛山装修 瓷砖求推荐 多少钱' });
  assert.equal(r.hit, false);
});

console.log('抖音链接抽取：');
t('本地自检服务器 /video/ 链接 → 原样保留（不跳 douyin 域）', () => {
  const urls = runExtract({
    host: '127.0.0.1:5173',
    anchors: [
      { href: 'http://127.0.0.1:5173/video/000001' },
      { href: 'http://127.0.0.1:5173/video/000002' },
    ],
  });
  assert.deepEqual(urls, [
    'http://127.0.0.1:5173/video/000001',
    'http://127.0.0.1:5173/video/000002',
  ]);
});
t('douyin 域内 modal_id 链接 → 转成 /video/{id}', () => {
  const urls = runExtract({
    host: 'www.douyin.com',
    anchors: [{ href: 'https://www.douyin.com/search/kw?modal_id=123456789' }],
  });
  assert.deepEqual(urls, ['https://www.douyin.com/video/123456789']);
});
t('非 douyin 域的 modal_id 链接 → 忽略（防止本地页被误转）', () => {
  const urls = runExtract({
    host: '127.0.0.1:5173',
    anchors: [{ href: 'http://127.0.0.1:5173/?modal_id=123456789' }],
  });
  assert.deepEqual(urls, []);
});
t('卡片非 <a> → 从卡片 HTML 兜底捞视频 id（本地源）', () => {
  const urls = runExtract({
    host: '127.0.0.1:5173',
    cards: [{ innerHTML: '<div data-href="/video/000009">x</div>' }],
  });
  assert.deepEqual(urls, ['http://127.0.0.1:5173/video/000009']);
});
t('链接去重', () => {
  const urls = runExtract({
    host: 'www.douyin.com',
    anchors: [
      { href: 'https://www.douyin.com/video/111111' },
      { href: 'https://www.douyin.com/video/111111?from=search' },
    ],
  });
  assert.equal(urls.length, 1);
});

console.log(`\n全部通过：${passed} 个用例`);
