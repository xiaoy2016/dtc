/**
 * V2 页面脚本（T-05-024..026）：在 guest 页面上下文执行。
 * 相比 V1（整页 innerText 5000 截断）改为**分块返回**：
 *   headings / blocks(正文块) / lists(列表条目) / comments(评论) / 滚动指标。
 * 全部取 innerText（真机浏览器可用；jsdom 测试环境需 polyfill，见 test/b2b）。
 */

export interface GuestTextV2 {
  url: string;
  title: string;
  headings: string[];
  blocks: string[];
  lists: string[];
  comments: string[];
  scrollY?: number;
  innerHeight?: number;
}

const GATHER = `
  const seen = new Set();
  const push = (arr, t, min, max) => {
    const s = (t || '').replace(/\\s+/g, ' ').trim();
    if (!s || s.length < min || s.length > max) return;
    if (seen.has(s)) return;
    seen.add(s);
    if (arr.length < 150) arr.push(s);
  };
`;

/** 文本/标题/列表/评论分块提取（T-05-024/025） */
export const GUEST_TEXT_SCRIPT_V2 = `(() => {
  const out = {
    url: location.href,
    title: document.title || '',
    headings: [], blocks: [], lists: [], comments: [],
    scrollY: Math.round(window.scrollY || 0),
    innerHeight: window.innerHeight || 0,
  };
  ${GATHER}
  // 标题：h1-h3 + document.title 已取
  for (const h of document.querySelectorAll('h1,h2,h3')) {
    push(out.headings, h.innerText || h.textContent, 2, 120);
  }
  // 正文/列表候选：叶子级元素（不含块级容器子元素），避开整站容器
  const sel = 'p, li, dd, blockquote, [class*="title"], [class*="desc"], [class*="content"], [class*="text"], [class*="abstract"], [class*="company"]';
  for (const el of document.querySelectorAll(sel)) {
    const own = (el.innerText || el.textContent || '').trim();
    if (!own) continue;
    // 容器判定：内部还有 p/div/li 结构 → 只在无结构时整取
    if (el.querySelector('p, div, li, section, article')) continue;
    if (el.tagName === 'LI') push(out.lists, own, 4, 300);
    else push(out.blocks, own, 6, 300);
  }
  // 评论（T-05-005）：comment 特征容器取叶子
  for (const el of document.querySelectorAll('[class*="comment"], [data-e2e*="comment"]')) {
    if (el.querySelector('[class*="comment"], [data-e2e*="comment"]')) continue; // 只取最内层
    const t = (el.innerText || el.textContent || '').trim();
    if (t && t.length <= 500) push(out.comments, t, 4, 500);
  }
  return out;
})()`;

/** 链接 + 上下文（T-05-026：label + 同源约束留给调用方） */
export const GUEST_LINKS_SCRIPT_V2 = `(() => {
  const origin = location.origin;
  const seen = new Set(); const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    let href = ''; try { href = new URL(a.getAttribute('href') || '', location.href).href; } catch (e) { continue; }
    if (!href.startsWith(origin)) continue;
    if (href.split('#')[0] === location.href.split('#')[0]) continue;
    if (/\\.(jpg|jpeg|png|gif|webp|svg|mp4|pdf|zip|rar)$/i.test(href)) continue;
    const key = href.split('#')[0];
    if (seen.has(key)) continue; seen.add(key);
    const label = (a.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
    if (label.length < 4) continue;
    const ctx = a.closest('p,li,div');
    const context = ((ctx && ctx.innerText) || '').trim().replace(/\\s+/g, ' ').slice(0, 120);
    out.push({ label, href, context });
    if (out.length >= 60) break;
  }
  return out;
})()`;

/** 登录探测脚本在 b2b-login.ts（LOGIN_PROBE_SCRIPT），此处不重复 */
