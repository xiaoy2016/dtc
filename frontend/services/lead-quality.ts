/**
 * FR-E8 线索质量规则引擎（设计：docs/需求/5-线索质量设计.html，ADR-0006）
 * 纯函数 evaluate() 可单测；输出结构即 contract.ts 的 LeadQualityAssessment（FR-E8.1 可解释）。
 *
 * 硬约束（PRD 决议 #6）：评分权重与阈值必须由 golden set（≥100 条人工标注）校准后评审固化。
 * 当前为等权占位版：权重 1/6、ruleVersion 显式标注 uncalibrated、占位期评分只展示不参与自动排除。
 */

import type {
  LeadCandidate,
  LeadQualityAssessment,
  LeadQualityDimensionAssessment,
  LeadQualityDimensionKey,
} from '../../client/shared/contract';

/**
 * v11 零密钥化：AI 评分轨（aiEvaluateQuality/buildAiUserContent/提示词）已删除。
 * 质量评估仅保留规则引擎轨（judgeSource='rule'）；AI 能力由 WorkBuddy 承载。
 */

/** 规则配置：权重走配置表，golden set 校准后升版固化 */
export interface LeadQualityRuleConfig {
  ruleVersion: string;
  /** golden set 校准完成前为 false（等权占位，不参与自动排除） */
  calibrated: boolean;
  /** 六维权重，求和应为 1 */
  weights: Record<LeadQualityDimensionKey, number>;
  /** ICP 关键词（行业/产品/客户类型）与目标区域；来自渠道/获客配置 */
  icp?: { keywords: string[]; regions?: string[] };
}

/** 默认配置：等权占位 + 未校准标注（ADR-0006） */
export const DEFAULT_QUALITY_RULE_CONFIG: LeadQualityRuleConfig = {
  ruleVersion: 'rule-v0-uncalibrated',
  calibrated: false,
  weights: {
    subject: 1 / 6,
    relevance: 1 / 6,
    signal: 1 / 6,
    contact: 1 / 6,
    freshness: 1 / 6,
    evidence: 1 / 6,
  },
};

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

interface DimResult {
  score: number;
  signals: string[];
  deductions: string[];
}

const CN_PHONE = /^1[3-9]\d{9}$/;
const EMAIL = /^[\w.+-]+@[\w-]+\.[\w.-]+$/;

/** 主体可信度：存在可核验企业主体；仅名称且无法核验不得标已验证 */
function assessSubject(c: LeadCandidate): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  if (!c.company.trim()) {
    return { score: 0, signals, deductions: ['缺少公司名，主体不可核验'] };
  }
  let score = 50;
  signals.push('公司名已抽取');
  if (c.url.trim()) {
    score += 25;
    signals.push('来源页 URL 可核验');
  }
  if (c.hits >= 2) {
    score += 25;
    signals.push(`同页命中 ${c.hits} 次`);
  }
  return { score: clamp(score), signals, deductions };
}

/** 业务相关性：与用户配置的 ICP 关键词/区域匹配；未配置则中性分并明示未判定 */
function assessRelevance(c: LeadCandidate, icp?: LeadQualityRuleConfig['icp']): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  if (!icp || icp.keywords.length === 0) {
    return { score: 50, signals, deductions: ['ICP 未配置，相关性未判定'] };
  }
  const text = [c.company, c.region, c.evidence, ...c.signals].join('\n');
  const hit = icp.keywords.filter((k) => k && text.includes(k));
  let score = 20;
  if (hit.length === 0) {
    deductions.push('无 ICP 关键词命中');
  } else {
    score = hit.length >= 3 ? 85 : 60;
    signals.push(`ICP 关键词命中：${hit.join('、')}`);
  }
  if (icp.regions?.length && c.region.trim() && icp.regions.includes(c.region)) {
    score += 10;
    signals.push(`目标区域命中：${c.region}`);
  }
  return { score: clamp(score), signals, deductions };
}

/** 需求信号：采购/招标/扩产/招聘等可解释信号；仅提企业名不算 */
function assessSignal(c: LeadCandidate): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  if (c.signals.length === 0) {
    return {
      score: 0,
      signals,
      deductions: ['无采购/招标/扩产等需求信号（仅提企业名不算）'],
    };
  }
  const score = clamp(30 * c.signals.length);
  for (const s of c.signals) signals.push(`需求信号：${s}`);
  return { score, signals, deductions };
}

/**
 * 联系方式可信度：区分「文本出现 / 格式有效 / 已验证可用」三级。
 * 规则引擎只做前两级（格式校验≠真实可用）；「已验证」由人工复核写入。
 */
function assessContact(c: LeadCandidate): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  if (c.contacts.length === 0) {
    return { score: 0, signals, deductions: ['无联系方式'] };
  }
  const valid = c.contacts.filter((x) => CN_PHONE.test(x) || EMAIL.test(x));
  if (valid.length >= 2) {
    signals.push(`${valid.length} 个联系方式格式有效`);
    return { score: 90, signals, deductions };
  }
  if (valid.length === 1) {
    signals.push('联系方式格式有效');
    return { score: 70, signals, deductions };
  }
  deductions.push('联系方式仅文本出现，未通过格式校验（校验≠真实可用）');
  return { score: 40, signals, deductions };
}

/** 时效性：observedAt 距今天数分档；无法判断标 unknown 不虚构 */
function assessFreshness(observedAt: string | undefined, now: Date): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  const t = observedAt ? Date.parse(observedAt) : NaN;
  if (Number.isNaN(t)) {
    return { score: 50, signals, deductions: ['无法判断采集时间（unknown，不虚构）'] };
  }
  const days = Math.floor((now.getTime() - t) / 86_400_000);
  if (days <= 7) {
    signals.push(`信息距今 ${days} 天内`);
    return { score: 90, signals, deductions };
  }
  if (days <= 30) {
    signals.push(`信息距今 ${days} 天`);
    return { score: 70, signals, deductions };
  }
  if (days <= 90) {
    deductions.push(`信息距今 ${days} 天，时效衰减`);
    return { score: 40, signals, deductions };
  }
  deductions.push(`信息已过时（距今 ${days} 天）`);
  return { score: 20, signals, deductions };
}

/** 证据完整度：缺原文片段/来源 URL 定位 → 不进正式线索表 */
function assessEvidence(c: LeadCandidate): DimResult {
  const signals: string[] = [];
  const deductions: string[] = [];
  if (!c.evidence.trim()) {
    return { score: 0, signals, deductions: ['缺原文片段，不进正式线索表'] };
  }
  if (!c.url.trim()) {
    deductions.push('缺来源 URL，证据链不完整');
    return { score: 50, signals, deductions };
  }
  signals.push('证据链完整（原文片段 + 来源 URL）');
  return { score: 90, signals, deductions };
}

/**
 * 规则评估入口（纯函数）。
 * @param input.candidate DetailExtractor 产出的线索候选
 * @param input.observedAt 采集/发布时间（来自 digest 元数据；缺省按 unknown 处理）
 * @param config 规则配置，缺省等权占位
 */
export function evaluateQuality(
  input: { candidate: LeadCandidate; observedAt?: string },
  config: LeadQualityRuleConfig = DEFAULT_QUALITY_RULE_CONFIG,
  now: Date = new Date()
): LeadQualityAssessment {
  const { candidate: c } = input;
  const dims: Record<LeadQualityDimensionKey, DimResult> = {
    subject: assessSubject(c),
    relevance: assessRelevance(c, config.icp),
    signal: assessSignal(c),
    contact: assessContact(c),
    freshness: assessFreshness(input.observedAt, now),
    evidence: assessEvidence(c),
  };

  const dimensions: LeadQualityDimensionAssessment[] = (
    Object.keys(dims) as LeadQualityDimensionKey[]
  ).map((key) => ({
    key,
    score: dims[key].score,
    weight: config.weights[key],
    signals: dims[key].signals,
    deductions: dims[key].deductions,
  }));

  const total = dimensions.reduce((acc, d) => acc + d.score * d.weight, 0);

  return {
    total: clamp(total),
    dimensions,
    ruleVersion: config.ruleVersion,
    judgeSource: 'rule',
    assessedAt: now.toISOString(),
    evidenceRefs: c.url.trim() ? [c.url.trim()] : [],
  };
}
