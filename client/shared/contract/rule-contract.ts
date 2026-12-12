/**
 * 采集规则契约（B2）—— 「能采任何网页」的通用 JSON 规则（纯逻辑，零 IO，可测）
 *
 * 设计（docs/archive/05-扩展采集引擎MVP.md §四.3）：
 *   - 规则 = itemSelector（条目列表，可翻页）+ fields（字段选择器）+ pagination（翻页）+ limits（上限）
 *   - validateRule：必填 name + fields≥1 + startUrls（http/https URL 校验），非法抛可读错误
 *   - normalizeRule：clamp limits、补默认值（version/updatedAt/id）
 *   - ruleDedupKey：sha1(JSON.stringify(排序键值对))——字段值排序后哈希，同内容去重
 *
 * 本文件不 import 任何运行环境（node API 仅 crypto 哈希），被引擎与测试两侧共用。
 */
import { createHash, randomUUID } from 'node:crypto';

/** 字段提取器：在条目（或整页）内按 selector 取值；attr 缺省 textContent.trim() */
export interface CollectRuleField {
  /** 字段名（记录 JSON 的键；也是去重哈希的键） */
  name: string;
  /** CSS 选择器（相对条目根；空串 = 条目根本身） */
  selector: string;
  /** 取值属性：缺省 'textContent'；支持 'innerHTML' 或任意 HTML 属性名（如 href/src/data-id） */
  attr?: string;
}

/** 翻页配置：DTC 侧循环驱动（扩展只执行 click_next 单步） */
export interface CollectRulePagination {
  /** next=点击"下一页"链接；load-more=点击加载更多按钮；scroll=滚动一屏（selector 缺省时生效） */
  type: 'next' | 'load-more' | 'scroll';
  /** 翻页元素选择器（scroll 可省略） */
  selector?: string;
}

/** 采集上限（normalizeRule clamp：maxItems 默认 100 上限 500；maxClicks 默认 20 上限 100） */
export interface CollectRuleLimits {
  maxItems?: number;
  maxClicks?: number;
  /** IT-1：水合等待毫秒（也接受顶层 settleMs，顶层优先） */
  settleMs?: number;
}

/** 采集规则（存储契约：capture_rules.rule_json） */
export interface CollectRule {
  /** 规则 id（缺省自动生成 rule-<uuid>；更新传同一 id → version 递增） */
  id: string;
  name: string;
  version: number;
  updatedAt: string;
  /** 起始 URL 列表（任务粒度的采集入口） */
  startUrls: string[];
  /** 条目列表选择器（缺省 = 整页单记录模式） */
  itemSelector?: string;
  /** 字段提取器（≥1） */
  fields: CollectRuleField[];
  pagination?: CollectRulePagination;
  limits?: CollectRuleLimits;
  /** IT-1：提取前水合等待毫秒（SPA 页主选择器未出现时轮询等待；0=不等待，默认 4000，上限 15000） */
  settleMs?: number;
}

/** limits clamp 边界 */
export const RULE_LIMIT_BOUNDS = {
  maxItems: { default: 100, max: 500 },
  maxClicks: { default: 20, max: 100 },
  settleMs: { default: 4000, max: 15000 },
} as const;

/** 注入面加固上限：规则字符串会进 ws 载荷与 DB（selector 传给 querySelector 无 eval 风险，但防超长/控制字符滥用） */
const MAX_SELECTOR_LEN = 500;
const MAX_NAME_LEN = 100;
const MAX_LABEL_LEN = 200;
const MAX_URL_LEN = 2048;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** 字符串安全检查：超长 / 控制字符直接拒绝（可读错误） */
function assertSafeStr(v: string, label: string, max: number): void {
  if (v.length > max) throw new Error(`${label} 超长（最多 ${max} 字符，收到 ${v.length}）`);
  if (CONTROL_CHARS.test(v)) throw new Error(`${label} 含非法控制字符`);
}

const PAGINATION_TYPES = ['next', 'load-more', 'scroll'] as const;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/** http/https URL 校验（返回规范化后的 URL 字符串） */
function normalizeUrl(raw: unknown, index: number): string {
  if (!isNonEmptyString(raw)) throw new Error(`startUrls[${index}] 必须是非空字符串`);
  assertSafeStr(raw, `startUrls[${index}]`, MAX_URL_LEN);
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(`startUrls[${index}] 不是合法 URL：${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`startUrls[${index}] 仅允许 http/https 协议：${raw}`);
  }
  const out = parsed.toString();
  if (out.length > MAX_URL_LEN) throw new Error(`startUrls[${index}] 规范化后超长（≤${MAX_URL_LEN} 字符）`);
  return out;
}

/**
 * 校验并标准化规则（validate + normalize 一体）。
 * 必填 name / fields≥1 / startUrls≥1；id 缺省自动生成；limits clamp；非法抛可读错误。
 */
export function validateRule(raw: unknown): CollectRule {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('规则必须是对象（{ name, fields, startUrls, ... }）');
  }
  const r = raw as Record<string, unknown>;

  if (!isNonEmptyString(r.name)) throw new Error('规则缺少必填字段 name（规则名）');
  const ruleName = r.name.trim();
  assertSafeStr(ruleName, '规则名 name', MAX_LABEL_LEN);

  if (!Array.isArray(r.fields) || r.fields.length === 0) {
    throw new Error('规则缺少必填字段 fields（至少 1 个字段提取器）');
  }
  const fields: CollectRuleField[] = r.fields.map((f, i) => {
    if (!f || typeof f !== 'object') throw new Error(`fields[${i}] 必须是对象（{ name, selector }）`);
    const fo = f as Record<string, unknown>;
    if (!isNonEmptyString(fo.name)) throw new Error(`fields[${i}] 缺少 name（字段名）`);
    if (typeof fo.selector !== 'string') throw new Error(`fields[${i}] 缺少 selector（CSS 选择器，可为空串）`);
    const fieldName = fo.name.trim();
    assertSafeStr(fieldName, `fields[${i}].name`, MAX_NAME_LEN);
    assertSafeStr(fo.selector, `fields[${i}].selector`, MAX_SELECTOR_LEN);
    const field: CollectRuleField = { name: fieldName, selector: fo.selector };
    if (fo.attr !== undefined) {
      if (!isNonEmptyString(fo.attr)) throw new Error(`fields[${i}].attr 必须是非空字符串`);
      const attr = fo.attr.trim();
      assertSafeStr(attr, `fields[${i}].attr`, MAX_NAME_LEN);
      field.attr = attr;
    }
    return field;
  });
  const fieldNames = new Set<string>();
  for (const f of fields) {
    if (fieldNames.has(f.name)) throw new Error(`fields 存在重复字段名：${f.name}`);
    fieldNames.add(f.name);
  }

  if (!Array.isArray(r.startUrls) || r.startUrls.length === 0) {
    throw new Error('规则缺少必填字段 startUrls（至少 1 个起始 URL）');
  }
  const startUrls = r.startUrls.map((u, i) => normalizeUrl(u, i));

  if (r.itemSelector !== undefined && !isNonEmptyString(r.itemSelector)) {
    throw new Error('itemSelector 必须是非空字符串（整页单记录模式请省略该字段）');
  }

  let pagination: CollectRulePagination | undefined;
  if (r.pagination !== undefined && r.pagination !== null) {
    if (typeof r.pagination !== 'object' || Array.isArray(r.pagination)) {
      throw new Error('pagination 必须是对象（{ type, selector? }）');
    }
    const p = r.pagination as Record<string, unknown>;
    if (!PAGINATION_TYPES.includes(p.type as never)) {
      throw new Error(`pagination.type 仅允许：${PAGINATION_TYPES.join(' / ')}`);
    }
    pagination = { type: p.type as CollectRulePagination['type'] };
    if (p.selector !== undefined) {
      if (!isNonEmptyString(p.selector)) throw new Error('pagination.selector 必须是非空字符串');
      const paginationSelector = p.selector.trim();
      assertSafeStr(paginationSelector, 'pagination.selector', MAX_SELECTOR_LEN);
      pagination.selector = paginationSelector;
    } else if (p.type !== 'scroll') {
      throw new Error(`pagination.type=${p.type} 需要提供 selector（翻页元素选择器）`);
    }
  }

  const limits: CollectRuleLimits = {};
  const clamp = (v: unknown, def: number, max: number): number => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n <= 0) return def;
    return Math.min(n, max);
  };
  if (r.limits !== undefined && r.limits !== null) {
    if (typeof r.limits !== 'object' || Array.isArray(r.limits)) throw new Error('limits 必须是对象');
    const l = r.limits as Record<string, unknown>;
    if (l.maxItems !== undefined) limits.maxItems = clamp(l.maxItems, RULE_LIMIT_BOUNDS.maxItems.default, RULE_LIMIT_BOUNDS.maxItems.max);
    if (l.maxClicks !== undefined) limits.maxClicks = clamp(l.maxClicks, RULE_LIMIT_BOUNDS.maxClicks.default, RULE_LIMIT_BOUNDS.maxClicks.max);
    if (l.settleMs !== undefined) limits.settleMs = clamp(l.settleMs, RULE_LIMIT_BOUNDS.settleMs.default, RULE_LIMIT_BOUNDS.settleMs.max);
  }

  // IT-1：settleMs 顶层与 limits.settleMs 二选一（顶层优先），clamp 后单值透传扩展
  const settleMsRaw = r.settleMs ?? (r.limits as Record<string, unknown> | undefined)?.settleMs;
  const settleMs = settleMsRaw !== undefined ? clamp(settleMsRaw, RULE_LIMIT_BOUNDS.settleMs.default, RULE_LIMIT_BOUNDS.settleMs.max) : undefined;

  const itemSelector = isNonEmptyString(r.itemSelector) ? r.itemSelector.trim() : undefined;
  if (itemSelector !== undefined) assertSafeStr(itemSelector, 'itemSelector', MAX_SELECTOR_LEN);
  const ruleId = isNonEmptyString(r.id) ? r.id.trim() : `rule-${randomUUID()}`;
  assertSafeStr(ruleId, '规则 id', MAX_LABEL_LEN);

  return {
    id: ruleId,
    name: ruleName,
    version: Number.isFinite(Number(r.version)) && Number(r.version) > 0 ? Math.round(Number(r.version)) : 1,
    updatedAt: new Date().toISOString(),
    startUrls,
    ...(itemSelector !== undefined ? { itemSelector } : {}),
    fields,
    ...(pagination ? { pagination } : {}),
    ...(Object.keys(limits).length ? { limits } : {}),
    ...(settleMs !== undefined ? { settleMs } : {}),
  };
}

/** 便捷别名（语义等价 validateRule：normalize 内嵌） */
export const normalizeRule = validateRule;

/**
 * 记录去重键：sha1(JSON.stringify(排序键值对))。
 * 字段名排序后序列化——同字段同内容 → 同 key（同内容去重），字段顺序无关。
 */
export function ruleDedupKey(record: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(record).sort()) sorted[k] = record[k];
  return createHash('sha1').update(JSON.stringify(sorted), 'utf8').digest('hex');
}
