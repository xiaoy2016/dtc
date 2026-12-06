/**
 * 本地确定性规则引擎（替代大模型意向分析，ADR-0029）
 *
 * 设计纪律：
 *   1. 纯函数：同样输入 → 同样输出，可复现、可审计、零外传。
 *   2. 可解释：每条命中都记录"信号 / 关键词 / 权重"，人工复核能看到打分依据。
 *   3. 可配置：词表由外部注入（行业词表），改词表不改代码。
 *   4. 不直接产生线索：只打分分级，是否转线索由人工复核决定（人在回路，合规）。
 */

import type { GradeResult, IntentGrade, RuleHit } from './types';
import { normalizeKeyPart } from './dedupe';

/** 单个信号规则：一组关键词 + 权重 */
export interface SignalRule {
  /** 信号类型（与七类意向信号对齐，噪声用 Noise） */
  signal: string;
  /** 命中关键词（子串匹配，大小写不敏感） */
  keywords: string[];
  /** 命中权重（正=意向，负=噪声惩罚） */
  weight: number;
}

/** 规则配置（行业词表 + 分级阈值） */
export interface RuleConfig {
  rules: SignalRule[];
  /** 噪声惩罚：命中噪声词时每条额外扣分 */
  noisePenalty: number;
  /** 分级阈值（按 score 从高到低） */
  thresholds: { high: number; medium: number; low: number };
  /** 分数上限 */
  maxScore: number;
}

/** 建材家居/家装行业默认词表（用户默认行业，可被配置覆盖） */
export const DEFAULT_RULE_CONFIG: RuleConfig = {
  rules: [
    { signal: 'DirectPurchase', keywords: ['想买', '在哪买', '哪里买', '下单', '有货吗', '怎么买', '求链接'], weight: 30 },
    { signal: 'PriceAsk', keywords: ['多少钱', '价格', '报价', '贵吗', '什么价', '价位', '预算'], weight: 25 },
    { signal: 'AskRecommend', keywords: ['推荐', '哪个好', '求告知', '什么牌子', '求建议', '有推荐吗'], weight: 18 },
    { signal: 'PainPoint', keywords: ['漏水', '甲醛', '售后差', '太贵', '踩坑', '后悔', '质量差'], weight: 15 },
    { signal: 'Compare', keywords: ['对比', '和哪个比', '区别', '哪个牌子', '性价比'], weight: 12 },
    { signal: 'LocalMatch', keywords: ['本地', '同城', '上门', '附近', '市区', '安装'], weight: 10 },
    { signal: 'TimeSensitive', keywords: ['急', '最近', '这周', '马上', '着急', '尽快'], weight: 8 },
    // 噪声：广告 / 灌水 / 表情刷屏
    { signal: 'Noise', keywords: ['加微信', '加v', '私信我', '代发', '刷单', '兼职', '点击关注'], weight: 0 },
  ],
  noisePenalty: 40,
  thresholds: { high: 55, medium: 30, low: 10 },
  maxScore: 100,
};

/** 归一化文本（去空白 / 全角转半角 / 小写）：包内唯一实现见 dedupe.normalizeKeyPart */
const normalize = normalizeKeyPart;

/** 分数 → 分级 */
export function toGrade(score: number, cfg: RuleConfig): IntentGrade {
  if (score >= cfg.thresholds.high) return 'high';
  if (score >= cfg.thresholds.medium) return 'medium';
  if (score >= cfg.thresholds.low) return 'low';
  return 'irrelevant';
}

/**
 * 对单条评论文本打分。
 *
 * 算法：
 *   1. 归一化文本；
 *   2. 遍历规则，命中的意向信号各计一次权重（同信号多词命中只取最高一次，避免堆词刷分）；
 *   3. 命中噪声信号按条数扣 noisePenalty；
 *   4. clamp 到 [0, maxScore]；
 *   5. 分级 + 收集命中原因。
 *
 * @param text 评论文本
 * @param cfg  规则配置（缺省用行业默认词表）
 */
export function scoreComment(text: string, cfg: RuleConfig = DEFAULT_RULE_CONFIG): GradeResult {
  const norm = normalize(text ?? '');
  const hits: RuleHit[] = [];
  let raw = 0;
  let noiseCount = 0;

  for (const rule of cfg.rules) {
    let matched: string | null = null;
    for (const kw of rule.keywords) {
      if (norm.includes(normalize(kw))) {
        matched = kw;
        break;
      }
    }
    if (!matched) continue;
    if (rule.signal === 'Noise') {
      noiseCount += 1;
      hits.push({ signal: 'Noise', keyword: matched, weight: -cfg.noisePenalty });
      continue;
    }
    raw += rule.weight;
    hits.push({ signal: rule.signal, keyword: matched, weight: rule.weight });
  }

  const score = Math.max(0, Math.min(cfg.maxScore, raw - noiseCount * cfg.noisePenalty));
  return { score, grade: toGrade(score, cfg), hits };
}

/** 命中原因 → 可读摘要（"询价:多少钱(+25)；本地:同城(+10)"） */
export function formatHitReasons(hits: RuleHit[], signalLabels: Record<string, string> = {}): string[] {
  return hits.map((h) => {
    const label = signalLabels[h.signal] ?? h.signal;
    return `${label}:${h.keyword}(${h.weight >= 0 ? '+' : ''}${h.weight})`;
  });
}

/** 七类意向信号的中文标签（复用既有语义，供 UI 展示） */
export const SIGNAL_LABELS: Record<string, string> = {
  DirectPurchase: '直购',
  PriceAsk: '询价',
  AskRecommend: '求推荐',
  PainPoint: '痛点',
  Compare: '对比',
  LocalMatch: '本地',
  TimeSensitive: '时效',
  Noise: '噪声',
};
