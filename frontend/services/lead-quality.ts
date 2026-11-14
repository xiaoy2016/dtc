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
import type { ChatMessage } from '../../client/shared/contract';
import { BOUNDARY_RULE, untrustedBlock } from '../../client/shared/untrusted';
import { chatText } from './llm';
import { extractJson } from '@/lib/utils';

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

/* --------------------------- AI 评分（双轨之 ai 轨） --------------------------- */

/** AI 评分提示词版本号（FR-E8.1：与规则版本一样随评估留痕，golden set 校准后升版） */
export const AI_QUALITY_PROMPT_VERSION = 'ai-quality-v0-uncalibrated';

const AI_SYSTEM_PROMPT = `你是 B2B 线索质量评估员。依据给定的线索候选与页面上下文，从六个维度独立打分（0~100）并给出可解释的命中信号与扣分原因：

- subject 主体可信度：存在可核验企业主体；仅名称且无法核验不得给高分
- relevance 业务相关性：与给定 ICP 关键词/区域的匹配程度
- signal 需求信号：采购/招标/扩产/招聘等可解释信号；仅提企业名不算
- contact 联系方式可信度：文本出现（低）/格式有效（中）/已验证（高）
- freshness 时效性：依据采集时间判断；无法判断给 50 并注明
- evidence 证据完整度：缺原文片段或来源 URL 必须扣分

输出要求（严格遵守）：
- 只输出一个 JSON 对象，不要输出任何其他文字或代码块标记
- 不编造证据与事实；无法判断就注明，不许虚构
- 结构：{"total": 0-100 整数, "dimensions": [{"key": "…", "score": 0-100 整数, "signals": ["…"], "deductions": ["…"]}]}
- dimensions 必须恰好覆盖六个 key 各一条：subject/relevance/signal/contact/freshness/evidence${BOUNDARY_RULE}`;

const trimText = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const cleanArr = (v: unknown, max = 8) =>
  Array.isArray(v)
    ? v.map((x) => trimText(x, 200)).filter(Boolean).slice(0, max)
    : [];

/** AI 评分 user content（T-E10-002）：线索候选（页面抽取产物）与页面摘要上下文
 *  均为不可信内容，分别以 untrustedBlock 包裹（ADR-0009）。导出供单测断言分层格式。 */
export function buildAiUserContent(
  input: { candidate: LeadCandidate; observedAt?: string; context?: AiQualityContext }
): string {
  const c = input.candidate;
  const candidateLines = [
    `公司名：${trimText(c.company, 120) || '（无）'}`,
    `联系方式：${c.contacts.length ? c.contacts.map((x) => trimText(x, 80)).join('；') : '（无）'}`,
    `地区：${trimText(c.region, 60) || '（无）'}`,
    `信号词：${c.signals.length ? c.signals.map((x) => trimText(x, 60)).join('、') : '（无）'}`,
    `证据原文：${trimText(c.evidence, 600) || '（无）'}`,
    `来源 URL：${trimText(c.url, 300) || '（无）'}`,
    `采集时间：${trimText(input.observedAt, 40) || '（无法判断）'}`,
  ].join('\n');
  const ctx = input.context;
  const ctxLines: string[] = [];
  if (ctx) {
    if (ctx.saw) ctxLines.push(`页面摘要（看到什么）：${trimText(ctx.saw, 200)}`);
    if (ctx.found?.length) ctxLines.push(`页面发现：${ctx.found.slice(0, 6).map((x) => trimText(x, 120)).join('；')}`);
    if (ctx.summary) ctxLines.push(`页面小结：${trimText(ctx.summary, 300)}`);
  }
  const parts = [
    '请评估以下线索候选并按结构输出 JSON：',
    untrustedBlock('线索候选', candidateLines),
  ];
  if (ctxLines.length) parts.push(untrustedBlock('摘要转述', ctxLines.join('\n')));
  return parts.filter(Boolean).join('\n');
}

export interface AiQualityContext {
  saw?: string;
  found?: string[];
  summary?: string;
}

/**
 * AI 评分入口（双轨之 ai 轨）。与规则引擎分别留痕（judgeSource='ai'），不混写同字段。
 * 输出限定结构（FR-E10 数据边界）：畸形输出整体丢弃返回 null，不做部分采信。
 */
export async function aiEvaluateQuality(
  input: { candidate: LeadCandidate; observedAt?: string; context?: AiQualityContext },
  config: LeadQualityRuleConfig = DEFAULT_QUALITY_RULE_CONFIG,
  now: Date = new Date()
): Promise<LeadQualityAssessment | null> {
  const messages: ChatMessage[] = [
    { role: 'system', content: AI_SYSTEM_PROMPT },
    { role: 'user', content: buildAiUserContent(input) },
  ];
  const raw = await chatText(messages, { temperature: 0.2 });
  let dto: { total?: unknown; dimensions?: unknown } | null = null;
  try {
    dto = extractJson<{ total?: unknown; dimensions?: unknown }>(raw);
  } catch {
    return null; // 畸形输出整体丢弃，不做部分采信
  }
  if (!dto || typeof dto !== 'object' || !Array.isArray(dto.dimensions)) return null;

  const KEYS: LeadQualityDimensionKey[] = [
    'subject', 'relevance', 'signal', 'contact', 'freshness', 'evidence',
  ];
  const byKey = new Map<string, Record<string, unknown>>();
  if (Array.isArray(dto.dimensions)) {
    for (const d of dto.dimensions) {
      if (d && typeof d === 'object' && typeof (d as Record<string, unknown>).key === 'string') {
        byKey.set((d as Record<string, unknown>).key as string, d as Record<string, unknown>);
      }
    }
  }

  const dimensions: LeadQualityDimensionAssessment[] = KEYS.map((key) => {
    const d = byKey.get(key);
    const score = Number(d?.score);
    return {
      key,
      score: Number.isFinite(score) ? clamp(score) : 0,
      weight: config.weights[key],
      signals: cleanArr(d?.signals),
      deductions: d
        ? cleanArr(d.deductions)
        : ['AI 未评估此维度'],
    };
  });

  const aiTotal = Number(dto.total);
  const total = Number.isFinite(aiTotal)
    ? clamp(aiTotal)
    : clamp(dimensions.reduce((acc, d) => acc + d.score * d.weight, 0));

  return {
    total,
    dimensions,
    ruleVersion: AI_QUALITY_PROMPT_VERSION,
    judgeSource: 'ai',
    assessedAt: now.toISOString(),
    evidenceRefs: input.candidate.url.trim() ? [input.candidate.url.trim()] : [],
  };
}
