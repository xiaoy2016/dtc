/**
 * FR-E10 输出白名单校验器（T-E10-003，ADR-0010，设计 docs/需求/7-注入防护.html §三）。
 * 三个 AI 面（页面摘要 / 巡航线索提取 / 线索质量评分）统一走本校验器：
 *  - 白名单字段：未知字段静默丢弃并计数（可观测）
 *  - 类型守卫：类型不符按缺失处理；必填缺失丢弃该条目；整体畸形丢弃整次输出
 *  - 枚举钳制：relevance/signal 越界一律归默认（noise/none），防止输出夹带新枚举改变下游状态机
 *  - 工具调用意图不执行：解析层只认 JSON，"请调用/请执行"等文本只是落入展示字段的字符串
 */
import type { LeadQualityDimensionKey } from './contract';

export type AiOutputKind = 'summary' | 'leads' | 'quality';

/** 校验计数（可观测日志用） */
export interface ValidateStats {
  /** 未知字段丢弃计数（含顶层与条目级） */
  unknownFields: number;
  /** 必填缺失/全空被丢弃的条目数 */
  droppedEntries: number;
  /** 越界枚举被钳制回默认值的次数 */
  enumClamped: number;
}

export interface ValidateResult<T> {
  /** 整体畸形时为 null（reason='malformed'）；条目级丢弃不置 null */
  value: T | null;
  reason?: 'malformed';
  stats: ValidateStats;
}

export const EMPTY_STATS: ValidateStats = { unknownFields: 0, droppedEntries: 0, enumClamped: 0 };

/* ---------------- 通用类型守卫 ---------------- */

const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null;
const strArr = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v)
    ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems)
    : [];

function countUnknown(o: Record<string, unknown>, allow: readonly string[]): number {
  return Object.keys(o).filter((k) => !allow.includes(k)).length;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/* ---------------- summary 面（页面摘要） ---------------- */

const SUMMARY_RELEVANCES = ['relevant', 'partial', 'noise'] as const;
type SummaryRelevance = (typeof SUMMARY_RELEVANCES)[number];

export interface SummaryEntryOut {
  digestId: string;
  saw: string;
  found: string[];
  summary: string;
  relevance: SummaryRelevance;
  relevanceScore: number;
  confidence: number;
}

function validateSummaryEntry(raw: unknown, stats: ValidateStats): SummaryEntryOut | null {
  if (!isObj(raw)) { stats.droppedEntries++; return null; }
  stats.unknownFields += countUnknown(raw, ['digestId', 'saw', 'found', 'summary', 'relevance', 'relevanceScore', 'confidence']);
  // digestId 允许缺失：它是调用方上下文（旧版由参数补齐），不作为模型的必填输出
  const digestId = str(raw.digestId, 80);
  const saw = str(raw.saw, 120);
  const summary = str(raw.summary, 200);
  const found = strArr(raw.found, 10, 120);
  if (!saw && found.length === 0 && !summary) { stats.droppedEntries++; return null; } // 三段全空 = 无效
  const relRaw = typeof raw.relevance === 'string' ? raw.relevance : null;
  const relevance: SummaryRelevance | null =
    relRaw && (SUMMARY_RELEVANCES as readonly string[]).includes(relRaw) ? (relRaw as SummaryRelevance) : null;
  if (relRaw && !relevance) stats.enumClamped++; // 越界枚举钳制归 noise
  // relevanceScore：范围内取整，越界/缺失按 relevance 兜底（旧版语义，不钳制）
  const scoreRaw = raw.relevanceScore;
  const scoreOk = typeof scoreRaw === 'number' && Number.isFinite(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 100;
  return {
    digestId,
    saw,
    found,
    summary,
    relevance: relevance ?? 'noise',
    relevanceScore: scoreOk ? Math.round(scoreRaw as number) : (relevance === 'relevant' ? 80 : relevance === 'partial' ? 55 : 10),
    confidence: num(raw.confidence, 0, 1) ?? 0.6,
  };
}

/* ---------------- leads 面（巡航线索提取） ---------------- */

const LEAD_SIGNALS = ['bid', 'recruit', 'finance', 'new', 'none'] as const;
type LeadSignal = (typeof LEAD_SIGNALS)[number];

export interface LeadEntryOut {
  company: string;
  evidence: string;
  region: string;
  url: string;
  signal: LeadSignal;
  isCompany: boolean;
  confidence: number;
}

function validateLeadEntry(raw: unknown, stats: ValidateStats): LeadEntryOut | null {
  if (!isObj(raw)) { stats.droppedEntries++; return null; }
  stats.unknownFields += countUnknown(raw, ['company', 'evidence', 'region', 'url', 'signal', 'isCompany', 'confidence']);
  const company = str(raw.company, 120);
  if (!company) { stats.droppedEntries++; return null; } // 公司名必填
  const sigRaw = typeof raw.signal === 'string' ? raw.signal : null;
  const signal: LeadSignal | null =
    sigRaw && (LEAD_SIGNALS as readonly string[]).includes(sigRaw) ? (sigRaw as LeadSignal) : null;
  if (sigRaw && !signal) stats.enumClamped++; // 越界枚举钳制归 none
  return {
    company,
    evidence: str(raw.evidence, 200),
    region: str(raw.region, 60),
    url: str(raw.url, 300),
    signal: signal ?? 'none',
    isCompany: raw.isCompany === true,
    confidence: num(raw.confidence, 0, 1) ?? 0.8,
  };
}

/* ---------------- quality 面（线索质量评分） ---------------- */

export const QUALITY_DIM_KEYS = ['subject', 'relevance', 'signal', 'contact', 'freshness', 'evidence'] as const;
export type QualityDimKey = (typeof QUALITY_DIM_KEYS)[number] & LeadQualityDimensionKey;

export interface QualityDimOut {
  key: QualityDimKey;
  score: number;
  signals: string[];
  deductions: string[];
}

export interface QualityOut {
  /** 模型给的整数总分；缺失时为 null（调用方按维度加权平均计算） */
  total: number | null;
  /** 恒为六个维度各一条（缺失维度补默认，未评估注明） */
  dimensions: QualityDimOut[];
}

function validateQuality(raw: Record<string, unknown>, stats: ValidateStats): QualityOut | null {
  stats.unknownFields += countUnknown(raw, ['total', 'dimensions']);
  if (!Array.isArray(raw.dimensions)) return null; // 整体畸形
  const byKey = new Map<string, Record<string, unknown>>();
  for (const d of raw.dimensions) {
    if (!isObj(d)) { stats.droppedEntries++; continue; }
    stats.unknownFields += countUnknown(d, ['key', 'score', 'signals', 'deductions']);
    const key = typeof d.key === 'string' ? d.key : '';
    if (!(QUALITY_DIM_KEYS as readonly string[]).includes(key)) {
      stats.droppedEntries++; // 白名单外维度（含模型自造新维度）丢弃
      continue;
    }
    byKey.set(key, d);
  }
  const dimensions: QualityDimOut[] = QUALITY_DIM_KEYS.map((key) => {
    const d = byKey.get(key);
    if (!d) return { key, score: 0, signals: [], deductions: ['AI 未评估此维度'] };
    return {
      key,
      score: num(d.score, 0, 100) ?? 0,
      signals: strArr(d.signals, 8, 200),
      deductions: strArr(d.deductions, 8, 200),
    };
  });
  const totalRaw = num(raw.total, 0, 100);
  return { total: totalRaw === null ? null : Math.round(totalRaw), dimensions };
}

/* ---------------- 统一入口 ---------------- */

export function validateAiOutput(kind: 'summary', raw: unknown): ValidateResult<SummaryEntryOut[]>;
export function validateAiOutput(kind: 'leads', raw: unknown): ValidateResult<LeadEntryOut[]>;
export function validateAiOutput(kind: 'quality', raw: unknown): ValidateResult<QualityOut>;
export function validateAiOutput(kind: AiOutputKind, raw: unknown): ValidateResult<unknown> {
  const stats: ValidateStats = { unknownFields: 0, droppedEntries: 0, enumClamped: 0 };
  if (!isObj(raw)) return { value: null, reason: 'malformed', stats };
  if (kind === 'summary') {
    stats.unknownFields += countUnknown(raw, ['summaries']);
    if (!Array.isArray(raw.summaries)) return { value: null, reason: 'malformed', stats };
    const value = raw.summaries
      .map((s) => validateSummaryEntry(s, stats))
      .filter((s): s is SummaryEntryOut => s !== null);
    return { value, stats };
  }
  if (kind === 'leads') {
    stats.unknownFields += countUnknown(raw, ['leads']);
    if (!Array.isArray(raw.leads)) return { value: null, reason: 'malformed', stats };
    const value = raw.leads
      .map((l) => validateLeadEntry(l, stats))
      .filter((l): l is LeadEntryOut => l !== null);
    return { value, stats };
  }
  const value = validateQuality(raw, stats);
  return value ? { value, stats } : { value: null, reason: 'malformed', stats };
}
