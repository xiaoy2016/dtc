/**
 * 翻页点击白名单守卫（v20 后 · D17 核心漏洞修复）
 *
 * 事实源（规则）：docs/安全与隐私.md §3 红线 3「click_next 仅用于下一页类导航，
 *   不得用于提交、下单、互动」；skills/SKILL.md §3A 纪律。
 * 本文件是该红线在代码侧的**单一可执行事实源**：扩展 background.js 与单测共用。
 *
 * 设计：纯逻辑、零 DOM 依赖——元素以「描述对象」传入，便于 node/vitest 直接测试。
 *   describePaginationElement(el) 只在扩展里做 DOM → 描述对象的转换；
 *   isSafePaginationElement(desc) 是判定本体，不碰 DOM。
 *
 * 判定 = 全部满足才允许（fail-closed）：
 *   ① 标签在白名单 A / BUTTON / SPAN / DIV / LI / AREA
 *   ② 非提交类 type（submit / reset / button 的 INPUT 一律拒）
 *   ③ 不在 <form> 内（阻断表单提交路径）
 *   ④ 无内联 on* 事件属性（阻断任意脚本执行）
 *   ⑤ href 非 javascript:/data:/vbscript:（阻断伪协议）
 *   ⑥ 命中翻页语义（rel=next / 关键词命中 id/class/aria-label/title/文本）
 * 未命中任何一项 → 拒绝，返回中文 reason 供 DTC 侧定位。
 */

/**
 * 把 DOM 元素转成判定用的纯描述对象（仅扩展侧调用）。
 * @param {Element} el
 * @returns {object}
 */
export function describePaginationElement(el) {
  const tag = String(el.tagName || '').toLowerCase();
  const attr = (n) => (typeof el.getAttribute === 'function' ? el.getAttribute(n) : null);
  const inlineHandlers = [];
  if (el.attributes) {
    for (const a of el.attributes) {
      if (/^on/i.test(a.name)) inlineHandlers.push(a.name);
    }
  }
  return {
    tag,
    type: String(attr('type') || '').toLowerCase(),
    href: String(attr('href') || ''),
    rel: String(attr('rel') || '').toLowerCase(),
    id: String(el.id || ''),
    className: String(el.className || ''),
    ariaLabel: String(attr('aria-label') || ''),
    title: String(attr('title') || ''),
    text: String((el.textContent || '').trim()).slice(0, 120),
    inForm: typeof el.closest === 'function' && Boolean(el.closest('form, [role="form"]')),
    inlineHandlers,
  };
}

/**
 * 翻页白名单判定本体（纯函数，零 DOM 依赖）。
 * @param {object|null|undefined} desc 元素描述对象（见 describePaginationElement）
 * @returns {{ ok: boolean, reason: string }} ok=true 表示允许 click_next 点击
 */
export function isSafePaginationElement(desc) {
  // 自包含：executeScript 只序列化函数体，常量必须在函数体内定义（D17 运行时修复）
  const ALLOWED_TAGS = new Set(['a', 'button', 'span', 'div', 'li', 'area']);
  const DANGEROUS_INPUT_TYPES = new Set(['submit', 'reset', 'button', 'image']);
  const PAGINATION_KEYWORDS = [
    'next', '下一页', '下页', '下一頁', '加载更多', '加载下一页', '查看更多', '更多评论',
    'load more', 'show more', 'more', 'older', 'continue', 'older posts',
    '›', '»', '→', '››', 'page-next', 'pagination', 'pager',
  ];
  if (!desc || typeof desc !== 'object') {
    return { ok: false, reason: '翻页元素描述为空' };
  }

  const tag = String(desc.tag || '').toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) {
    return { ok: false, reason: `翻页元素标签 ${tag || '(空)'} 不在白名单（A/BUTTON/SPAN/DIV/LI/AREA）` };
  }

  if (tag === 'input' || DANGEROUS_INPUT_TYPES.has(String(desc.type || '').toLowerCase())) {
    return { ok: false, reason: `拒绝提交/按钮型元素（tag=${tag} type=${desc.type || '(空)'}）` };
  }
  if (tag === 'button' && ['submit', 'reset'].includes(String(desc.type || '').toLowerCase())) {
    return { ok: false, reason: `拒绝 ${desc.type} 型按钮（会触发表单提交）` };
  }

  if (desc.inForm) {
    return { ok: false, reason: '拒绝表单内元素（click_next 不得提交/下单/互动）' };
  }

  if (Array.isArray(desc.inlineHandlers) && desc.inlineHandlers.length > 0) {
    return { ok: false, reason: `拒绝带内联事件属性的元素（${desc.inlineHandlers.join(',')}）` };
  }

  const href = String(desc.href || '').trim().toLowerCase();
  if (/^(javascript|data|vbscript):/.test(href)) {
    return { ok: false, reason: '拒绝伪协议 href（javascript:/data:/vbscript:）' };
  }

  const semanticFields = [
    String(desc.rel || ''),
    String(desc.id || ''),
    String(desc.className || ''),
    String(desc.ariaLabel || ''),
    String(desc.title || ''),
    String(desc.text || ''),
  ].join(' ').toLowerCase();

  const hit = PAGINATION_KEYWORDS.find((kw) => semanticFields.includes(kw));
  if (!hit) {
    return { ok: false, reason: '元素未命中翻页语义（rel / id / class / aria-label / title / 文本），疑似非导航元素' };
  }

  return { ok: true, reason: `命中翻页语义「${hit}」` };
}

/**
 * 供单测使用的关键词表副本（只读），避免测试重复硬编码。
 * @returns {readonly string[]}
 */
export function paginationKeywords() {
  return [
    'next', '下一页', '下页', '下一頁', '加载更多', '加载下一页', '查看更多', '更多评论',
    'load more', 'show more', 'more', 'older', 'continue', 'older posts',
    '›', '»', '→', '››', 'page-next', 'pagination', 'pager',
  ];
}
