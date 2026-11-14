/**
 * 建联守卫流水线（获客专题 v0.4 · doc4/A02）
 *
 * 唯一来源在主进程（doc4/01§二）：负面清单过滤 → 时段白名单 → 每日上限。
 * 任一不过即拒绝发送；渲染层不得复刻或绕过。
 */

import type { MiningAutomationConfig } from '../../shared/contract';

export interface GuardResult {
  ok: boolean;
  reason?: string;
}

/* ---------- 负面清单（唯一来源，可按需维护） ---------- */

/** 直白导流词（平台敏感，公屏/私信都禁） */
const DIVERT_WORDS = [
  '加v', '加V', '加vx', '加VX', '加微信', '加微', '威信', '薇信', '私信我微信',
  'weixin', 'wechat', '+v', '+V',
];

/** 绝对化承诺（广告法红线） */
const ABSOLUTE_WORDS = [
  '全网最低', '绝对环保', '零甲醛', '100%', '百分百', '绝对无',
  '最低价', '最强', '第一品牌', '国家级', '顶级',
];

/** 夸大宣传 */
const EXAGGERATION_WORDS = [
  '包治', '根治', '永久', '绝不', '稳赚', '躺赚',
];

const ALL_BLOCKED = [...DIVERT_WORDS, ...ABSOLUTE_WORDS, ...EXAGGERATION_WORDS];

/** 已知误报上下文：词 → 后缀排除列表（避免"威信保障""永久性"等合法表达误杀） */
const FALSE_POSITIVE_SUFFIXES: Record<string, string[]> = {
  '威信': ['保障', '体系', '度', '力'],
  '永久': ['性'],
};

/** 内容守卫：命中负面清单任一词即拒绝（带误报上下文排除） */
export function guardContent(text: string): GuardResult {
  const normalized = text.trim();
  if (!normalized) return { ok: false, reason: '内容为空' };
  for (const word of ALL_BLOCKED) {
    const idx = normalized.indexOf(word);
    if (idx < 0) continue;
    // 检查是否属于误报上下文（词后紧跟排除后缀则跳过）
    const suffixes = FALSE_POSITIVE_SUFFIXES[word];
    if (suffixes) {
      const after = normalized.slice(idx + word.length, idx + word.length + 3);
      if (suffixes.some((s) => after.startsWith(s))) continue;
    }
    return { ok: false, reason: `命中负面清单：「${word}」` };
  }
  return { ok: true };
}

/* ---------- 时段白名单 ---------- */

/** 时段守卫：activeHours = [起始小时, 结束小时)，跨零点支持（如 [21, 9]） */
export function guardTime(config: MiningAutomationConfig, now: Date = new Date()): GuardResult {
  const [start, end] = config.activeHours;
  const h = now.getHours();
  const inRange = start <= end ? h >= start && h < end : h >= start || h < end;
  if (!inRange) {
    return { ok: false, reason: `当前不在执行时段（${start}:00–${end}:00）` };
  }
  return { ok: true };
}

/* ---------- 每日上限 ---------- */

export function guardDailyLimit(config: MiningAutomationConfig, sentToday: number): GuardResult {
  if (sentToday >= config.dailyLimit) {
    return { ok: false, reason: `已达今日发送上限（${sentToday}/${config.dailyLimit}），明日再续` };
  }
  return { ok: true };
}

/* ---------- 流水线 ---------- */

/** 发送前统一守卫入口：内容 + 时段 + 上限，按序全过才放行 */
export function runGuards(
  text: string,
  config: MiningAutomationConfig,
  sentToday: number,
  now: Date = new Date()
): GuardResult {
  const checks = [guardContent(text), guardTime(config, now), guardDailyLimit(config, sentToday)];
  for (const r of checks) {
    if (!r.ok) return r;
  }
  return { ok: true };
}
