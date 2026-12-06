/**
 * 采集规则契约单测（B2）
 *
 * 被测：packages/collect/src/rule-contract.ts（纯逻辑，零 IO）。
 * 锁语义：validateRule 必填校验与可读错误 / URL 协议白名单 / limits clamp /
 * id 与默认值补齐 / ruleDedupKey 排序哈希稳定性与内容去重。
 */
import { describe, expect, it } from 'vitest';
import {
  validateRule,
  normalizeRule,
  ruleDedupKey,
  RULE_LIMIT_BOUNDS,
  type CollectRule,
} from '../../packages/collect/src/rule-contract';

/** 最小合法规则 */
function baseRule(over: Partial<CollectRule> & Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '测试规则',
    startUrls: ['https://example.com/list'],
    fields: [{ name: 'title', selector: '.t' }],
    ...over,
  };
}

describe('validateRule：必填校验（可读错误）', () => {
  it('非对象输入抛错', () => {
    expect(() => validateRule(null)).toThrow('规则必须是对象');
    expect(() => validateRule('x')).toThrow('规则必须是对象');
    expect(() => validateRule([])).toThrow('规则必须是对象');
  });

  it('缺 name / fields / startUrls 分别报可读错误', () => {
    const { name: _n, ...noName } = baseRule();
    expect(() => validateRule(noName)).toThrow('name');
    const { fields: _f, ...noFields } = baseRule();
    expect(() => validateRule(noFields)).toThrow('fields');
    const { startUrls: _s, ...noUrls } = baseRule();
    expect(() => validateRule(noUrls)).toThrow('startUrls');
  });

  it('fields 空数组 / 字段缺 name / 缺 selector / 重复字段名均报错', () => {
    expect(() => validateRule(baseRule({ fields: [] }))).toThrow('至少 1 个字段');
    expect(() => validateRule(baseRule({ fields: [{ selector: '.a' }] }))).toThrow('fields[0] 缺少 name');
    expect(() => validateRule(baseRule({ fields: [{ name: 'x' }] }))).toThrow('fields[0] 缺少 selector');
    expect(() => validateRule(baseRule({
      fields: [{ name: 'x', selector: '' }, { name: 'x', selector: '.b' }],
    }))).toThrow('重复字段名');
  });

  it('startUrls 非法 URL / 非 http(s) 协议报错（带序号可读）', () => {
    expect(() => validateRule(baseRule({ startUrls: ['不是URL'] }))).toThrow('startUrls[0] 不是合法 URL');
    expect(() => validateRule(baseRule({ startUrls: ['ftp://example.com'] }))).toThrow('仅允许 http/https');
    expect(() => validateRule(baseRule({ startUrls: ['https://a.com', 'bad'] }))).toThrow('startUrls[1]');
    expect(() => validateRule(baseRule({ startUrls: [42] }))).toThrow('必须是非空字符串');
  });

  it('pagination 非法 type / 缺 selector / limits 非 object 报错', () => {
    expect(() => validateRule(baseRule({ pagination: { type: 'magic' } }))).toThrow('pagination.type 仅允许');
    expect(() => validateRule(baseRule({ pagination: { type: 'next' } }))).toThrow('需要提供 selector');
    expect(() => validateRule(baseRule({ pagination: { type: 'scroll', selector: ' ' } }))).toThrow('pagination.selector');
    expect(() => validateRule(baseRule({ limits: 'x' }))).toThrow('limits 必须是对象');
    // scroll 允许无 selector
    expect(() => validateRule(baseRule({ pagination: { type: 'scroll' } }))).not.toThrow();
  });

  it('注入面加固：超长 selector / 控制字符 / 超长 URL 拒绝（防 ws 载荷与 DB 滥用）', () => {
    expect(() => validateRule(baseRule({ itemSelector: '.'.repeat(501) }))).toThrow('itemSelector 超长');
    expect(() => validateRule(baseRule({ fields: [{ name: 't', selector: '.a\t.b' }] }))).toThrow('控制字符');
    expect(() => validateRule(baseRule({ fields: [{ name: 't\u0000b', selector: '.a' }] }))).toThrow('控制字符');
    expect(() => validateRule(baseRule({ pagination: { type: 'next', selector: 'x'.repeat(501) } }))).toThrow('pagination.selector 超长');
    expect(() => validateRule(baseRule({ startUrls: [`https://a.com/${'x'.repeat(2100)}`] }))).toThrow('startUrls[0]');
    // 边界内放行：500 字符 selector 合法
    expect(() => validateRule(baseRule({ itemSelector: '.'.repeat(500) }))).not.toThrow();
  });
});

describe('validateRule / normalizeRule：标准化与默认值', () => {
  it('id 缺省自动生成（rule- 前缀），显式 id 保留', () => {
    const auto = validateRule(baseRule());
    expect(auto.id).toMatch(/^rule-/);
    const explicit = validateRule(baseRule({ id: 'rule-x' }));
    expect(explicit.id).toBe('rule-x');
  });

  it('limits clamp：maxItems ≤500、maxClicks ≤100、非法值回落默认', () => {
    const clamped = validateRule(baseRule({ limits: { maxItems: 9999, maxClicks: 500 } }));
    expect(clamped.limits?.maxItems).toBe(RULE_LIMIT_BOUNDS.maxItems.max); // 500
    expect(clamped.limits?.maxClicks).toBe(RULE_LIMIT_BOUNDS.maxClicks.max); // 100
    const defaults = validateRule(baseRule({ limits: { maxItems: 0, maxClicks: -5 } }));
    expect(defaults.limits?.maxItems).toBe(RULE_LIMIT_BOUNDS.maxItems.default); // 100
    expect(defaults.limits?.maxClicks).toBe(RULE_LIMIT_BOUNDS.maxClicks.default); // 20
    // 缺 limits → 不带 limits 键（引擎侧用边界默认值）
    const none = validateRule(baseRule());
    expect(none.limits).toBeUndefined();
  });

  it('URL 规范化 + version/updatedAt/attr 默认值补齐', () => {
    const r = validateRule(baseRule({
      startUrls: ['https://example.com/list?a=1'],
      fields: [{ name: 'link', selector: 'a', attr: 'href' }],
    }));
    expect(r.startUrls[0]).toBe('https://example.com/list?a=1');
    expect(r.version).toBe(1);
    expect(r.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(r.fields[0].attr).toBe('href');
    // normalizeRule 与 validateRule 同语义（clamp 内嵌）
    expect(normalizeRule(baseRule({ limits: { maxItems: 9999 } })).limits?.maxItems).toBe(500);
  });
});

describe('ruleDedupKey：排序哈希（内容去重）', () => {
  it('键序无关：同内容不同键序 → 同 key', () => {
    const a = ruleDedupKey({ title: '标题', price: '99' });
    const b = ruleDedupKey({ price: '99', title: '标题' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{40}$/); // sha1 hex
  });

  it('不同内容 → 不同 key；同 key 判定为同内容去重依据', () => {
    const a = ruleDedupKey({ title: '标题A' });
    const b = ruleDedupKey({ title: '标题B' });
    expect(a).not.toBe(b);
  });

  it('值为 undefined 的键不参与哈希歧义（JSON 序列化丢弃 undefined）', () => {
    const a = ruleDedupKey({ title: 'x', extra: undefined });
    const b = ruleDedupKey({ title: 'x' });
    expect(a).toBe(b);
  });
});
