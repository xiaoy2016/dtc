/**
 * 插件守卫层测试 · 翻页点击白名单（chrome-extension/pagination-guard.js）。
 *
 * D17 红线的代码侧单一事实源：click_next 只准点「下一页/加载更多」导航元素，
 * 不得提交 / 下单 / 互动。background.js 与本测试共用同一文件——测试红即线上红。
 * 全矩阵 fail-closed：六项判定任一不满足即拒，且拒绝必须给出中文 reason。
 */
import { describe, expect, it } from 'vitest';
import { describePaginationElement, isSafePaginationElement, paginationKeywords } from '../../chrome-extension/pagination-guard.js';

/** 造一个合法翻页元素描述（再按用例逐项破坏） */
function safeDesc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag: 'a',
    type: '',
    href: '/page/2',
    rel: '',
    id: 'page-next',
    className: 'pagination-next',
    ariaLabel: '',
    title: '',
    text: '下一页',
    inForm: false,
    inlineHandlers: [],
    ...overrides,
  };
}

describe('翻页守卫 · 放行面', () => {
  it('命中翻页语义的 a/button/span/div/li 放行', () => {
    for (const tag of ['a', 'button', 'span', 'div', 'li']) {
      const out = isSafePaginationElement(safeDesc({ tag, id: '', className: '', text: tag === 'a' ? '下一页' : 'load more' }));
      expect(out.ok, `${tag} 应放行：${out.reason}`).toBe(true);
    }
  });

  it('rel=next / aria-label / title 任一字段命中语义均可放行', () => {
    expect(isSafePaginationElement(safeDesc({ rel: 'next', id: '', className: '', text: '' })).ok).toBe(true);
    expect(isSafePaginationElement(safeDesc({ id: '', className: '', ariaLabel: 'Go to next page', text: '' })).ok).toBe(true);
    expect(isSafePaginationElement(safeDesc({ id: '', className: '', title: '加载更多', text: '' })).ok).toBe(true);
  });

  it('关键词表可从守卫本体读取（避免测试与实现双份硬编码漂移）', () => {
    const kws = paginationKeywords();
    expect(kws).toContain('next');
    expect(kws).toContain('下一页');
    expect(kws).toContain('加载更多');
  });
});

describe('翻页守卫 · 拦截面（fail-closed 全矩阵）', () => {
  it('空描述 / 未知结构直接拒绝', () => {
    expect(isSafePaginationElement(null).ok).toBe(false);
    expect(isSafePaginationElement(undefined).ok).toBe(false);
    expect(isSafePaginationElement('a' as unknown as Record<string, unknown>).ok).toBe(false);
  });

  it('标签不在白名单（input/iframe/form…）拒绝', () => {
    const out = isSafePaginationElement(safeDesc({ tag: 'input', type: 'text', id: 'page-next' }));
    expect(out.ok).toBe(false);
    expect(out.reason).toContain('白名单');
  });

  it('提交/重置型按钮拒绝（会触发表单提交）', () => {
    expect(isSafePaginationElement(safeDesc({ tag: 'button', type: 'submit', text: '下一页' })).ok).toBe(false);
    expect(isSafePaginationElement(safeDesc({ tag: 'button', type: 'reset', text: '下一页' })).ok).toBe(false);
    const dangerous = isSafePaginationElement(safeDesc({ tag: 'input', type: 'submit', id: 'page-next' }));
    expect(dangerous.ok).toBe(false);
  });

  it('表单内元素一律拒绝（阻断提交路径）', () => {
    const out = isSafePaginationElement(safeDesc({ inForm: true, id: '', className: '', text: '加载更多' }));
    expect(out.ok).toBe(false);
    expect(out.reason).toContain('表单');
  });

  it('带内联 on* 事件属性的元素拒绝（阻断任意脚本执行）', () => {
    const out = isSafePaginationElement(safeDesc({ inlineHandlers: ['onclick'] }));
    expect(out.ok).toBe(false);
    expect(out.reason).toContain('内联事件');
  });

  it('伪协议 href（javascript:/data:/vbscript:）拒绝', () => {
    for (const href of ['javascript:void(0)', 'data:text/html,<script>', 'vbscript:x']) {
      const out = isSafePaginationElement(safeDesc({ href }));
      expect(out.ok, `${href} 应拒绝`).toBe(false);
      expect(out.reason).toContain('伪协议');
    }
  });

  it('未命中翻页语义的元素拒绝（如「提交」「立即下单」）', () => {
    const submit = isSafePaginationElement(safeDesc({ id: 'btn-submit', className: '', text: '提交订单' }));
    expect(submit.ok).toBe(false);
    expect(submit.reason).toContain('翻页语义');
    const buy = isSafePaginationElement(safeDesc({ id: '', className: 'buy-now', text: '立即下单' }));
    expect(buy.ok).toBe(false);
  });

  it('每次拒绝都给出非空中文 reason（DTC 侧据此定位）', () => {
    for (const desc of [null, safeDesc({ tag: 'input' }), safeDesc({ id: '', className: '', text: '提交' }), safeDesc({ inForm: true })]) {
      const out = isSafePaginationElement(desc as Record<string, unknown>);
      expect(out.ok).toBe(false);
      expect(out.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('翻页守卫 · describePaginationElement（DOM → 描述对象转换）', () => {
  it('从真实 DOM 结构提取判定字段（内联 on* 属性入列）', () => {
    const el = {
      tagName: 'A',
      id: 'next',
      className: 'pager-item',
      textContent: ' 下一页 ',
      attributes: [
        { name: 'href', getAttribute() { return '/p2'; } },
        { name: 'onclick', getAttribute() { return 'go()'; } },
        { name: 'rel', getAttribute() { return 'next'; } },
      ],
      getAttribute(n: string) {
        const hit = (el.attributes as { name: string; getAttribute(): string }[]).find((a) => a.name === n);
        return hit ? hit.getAttribute() : null;
      },
      closest() { return null; },
    };
    const desc = describePaginationElement(el as unknown as Element);
    expect(desc.tag).toBe('a');
    expect(desc.href).toBe('/p2');
    expect(desc.rel).toBe('next');
    expect(desc.text).toBe('下一页');
    expect(desc.inlineHandlers).toEqual(['onclick']);
    expect(desc.inForm).toBe(false);
  });

  it('form 内元素 closest 命中 → inForm=true，配合守卫拒绝', () => {
    const el = {
      tagName: 'BUTTON',
      id: 'next',
      className: '',
      textContent: '下一页',
      attributes: [],
      getAttribute() { return null; },
      closest(sel: string) { return sel.includes('form') ? {} : null; },
    };
    const desc = describePaginationElement(el as unknown as Element);
    expect(desc.inForm).toBe(true);
    expect(isSafePaginationElement(desc).ok).toBe(false);
  });
});
