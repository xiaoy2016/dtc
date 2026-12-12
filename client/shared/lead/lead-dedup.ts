/**
 * FR-E9 重复检测引擎（设计：docs/需求/6-线索去重.html 第三章，T-E9-004）。
 * 纯函数：候选线索对存量 leads 逐级匹配（L1 信用代码 → L2 域名 → L3 联系方式
 * → L4 名称+地区 → L5 相似度），命中即停止在最高级；处置按 ADR-0008 分级表：
 * 精确键（L1/L2、L3+L4 多信号组合）自动合并，相似度类一律复核。
 *
 * 硬约束（PRD 决议 #7）：多信号一致才自动合并；阈值占位未校准（与 T-E8-006 共用
 * golden set 校准后升版），校准前 L5 一律进人工复核。
 */

import type { LeadCandidate, LeadDuplicateMatch, LeadIdentity, LeadMatchLevel } from '../contract/lead';
import {
  extractHost,
  normalizeCompanyName,
  normalizeContactList,
  normalizeRegionName,
  NAME_SUFFIX_VERSION,
} from './lead-normalize';

/** 去重规则配置：阈值走配置，golden set 校准后升版固化（ADR-0008） */
export interface DedupRuleConfig {
  ruleVersion: string;
  /** golden set 校准完成前为 false：相似度类一律复核，L5 阈值只用于排序提示 */
  calibrated: boolean;
  /** L5 名称相似度阈值（编辑距离），占位 0.85 */
  similarityThreshold: number;
}

/** 默认配置：未校准占位（ADR-0008） */
export const DEFAULT_DEDUP_RULE_CONFIG: DedupRuleConfig = {
  ruleVersion: `dedup-v0-uncalibrated+${NAME_SUFFIX_VERSION}`,
  calibrated: false,
  similarityThreshold: 0.85,
};

/** 检测输入侧：候选（入库前构造）+ 随候选保留的强标识字段 */
export interface DedupCandidateInput {
  candidate: LeadCandidate;
  /** 统一社会信用代码（存在时优先，L1） */
  creditCode?: string;
  /** 官网（取 host 归一，L2）；候选 url 是来源页不是官网，官网字段单列 */
  website?: string;
}

/** 存量侧最小结构（LeadRow 结构子集；identity 缺失时从行字段现算） */
export interface DedupExistingLead {
  id: string;
  name: string;
  phone: string;
  /** FR-E9 身份键（入库时随 identity 列落库；存量空行由引擎现算兜底） */
  identity?: Partial<LeadIdentity> | null;
  /** 已被合并的记录不再作为匹配目标（网关侧过滤，引擎双保险） */
  mergedInto?: string | null;
}

const LEVEL_ORDER: LeadMatchLevel[] = ['L1', 'L2', 'L3', 'L4', 'L5'];

/** 候选 → 身份键（入库网关调用后随 leads.identity 持久化） */
export function buildCandidateIdentity(input: DedupCandidateInput): LeadIdentity {
  const contacts = normalizeContactList(input.candidate.contacts);
  return {
    creditCode: (input.creditCode ?? '').trim().toUpperCase(),
    websiteHost: extractHost(input.website ?? ''),
    phones: contacts.filter((c) => /^\d+$/.test(c)),
    emails: contacts.filter((c) => c.includes('@')),
    nameNorm: normalizeCompanyName(input.candidate.company),
    regionNorm: normalizeRegionName(input.candidate.region),
  };
}

/** 存量行 → 身份键：identity 列优先，空缺字段从行字段现算（存量行 name/phone 可算，region 未知留空） */
export function identityOfExistingLead(row: DedupExistingLead): LeadIdentity {
  const id = row.identity ?? {};
  const rowContacts = normalizeContactList([row.phone].filter(Boolean));
  return {
    creditCode: (id.creditCode ?? '').trim().toUpperCase(),
    websiteHost: (id.websiteHost ?? '').trim(),
    phones: id.phones?.length ? id.phones : rowContacts.filter((c) => /^\d+$/.test(c)),
    emails: id.emails ?? [],
    nameNorm: id.nameNorm ?? normalizeCompanyName(row.name),
    regionNorm: id.regionNorm ?? '',
  };
}

/** 编辑距离相似度（0~1）：1 - dist/maxLen；任一为空返回 0 */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** 处置（ADR-0008）：auto-merge 仅限精确键 / 多信号组合；其余复核 */
export function dispositionOf(match: LeadDuplicateMatch): 'auto-merge' | 'review' {
  return match.confidence === 'high' ? 'auto-merge' : 'review';
}

function levelHit(
  level: LeadMatchLevel,
  cand: LeadIdentity,
  exist: LeadIdentity,
  leadId: string,
  similarity?: number
): LeadDuplicateMatch {
  const basisMap: Record<LeadMatchLevel, string> = {
    L1: `统一社会信用代码一致（${cand.creditCode}）`,
    L2: `官网域名一致（${cand.websiteHost}）`,
    L3: `联系方式一致（${[...cand.phones, ...cand.emails].filter((c) => exist.phones.includes(c) || exist.emails.includes(c)).join('、')}）`,
    L4: `名称归一键一致（${cand.nameNorm}）且地区一致（${cand.regionNorm}）`,
    L5: `名称相似度 ${((similarity ?? 0) * 100).toFixed(1)}%（阈值校准前仅提示，一律人工复核）`,
  };
  return {
    ruleLevel: level,
    matchedLeadId: leadId,
    confidence: level === 'L1' || level === 'L2' ? 'high' : level === 'L3' || level === 'L4' ? 'medium' : 'low',
    basis: basisMap[level],
    ...(similarity !== undefined ? { similarity } : {}),
  };
}

export interface DedupCheckResult {
  /** 主匹配（最高级别命中；无命中为 null） */
  match: LeadDuplicateMatch | null;
  /** 处置：auto-merge（精确键/多信号组合）或 review（进人工复核队列）；无命中为 null */
  disposition: 'auto-merge' | 'review' | null;
  /** 候选身份键（网关随 leads.identity 持久化） */
  identity: LeadIdentity;
  /** 全部命中明细（多候选全记，主匹配取最高级） */
  all: LeadDuplicateMatch[];
}

/**
 * 重复检测入口（纯函数）：对存量 leads 逐条按 L1→L5 逐级匹配，命中即停止在该条的
 * 最高级；跨条目取最高级为主匹配。L3 与 L4 命中同一记录时按决议 #7 升级为高置信
 * （多信号一致）。被合并（mergedInto 非空）的存量记录不作为匹配目标。
 */
export function leadDedupCheck(
  input: DedupCandidateInput,
  existing: readonly DedupExistingLead[],
  config: DedupRuleConfig = DEFAULT_DEDUP_RULE_CONFIG
): DedupCheckResult {
  const identity = buildCandidateIdentity(input);

  // 单条存量记录的全部命中（取最高级作为该条的匹配结果），并记录 L3/L4 组合升级
  const perLead: LeadDuplicateMatch[] = [];
  for (const row of existing) {
    if (row.mergedInto) continue; // 已被合并的记录不作为匹配目标
    const exist = identityOfExistingLead(row);
    const hits: LeadDuplicateMatch[] = [];

    if (identity.creditCode && exist.creditCode && identity.creditCode === exist.creditCode) {
      hits.push(levelHit('L1', identity, exist, row.id));
    }
    if (identity.websiteHost && exist.websiteHost && identity.websiteHost === exist.websiteHost) {
      hits.push(levelHit('L2', identity, exist, row.id));
    }
    const contactOverlap = [
      ...identity.phones.filter((p) => exist.phones.includes(p)),
      ...identity.emails.filter((e) => exist.emails.includes(e)),
    ];
    if (contactOverlap.length > 0) {
      hits.push(levelHit('L3', identity, exist, row.id));
    }
    const nameRegionHit =
      identity.nameNorm !== '' && exist.nameNorm !== '' &&
      identity.nameNorm === exist.nameNorm &&
      identity.regionNorm !== '' && exist.regionNorm !== '' &&
      identity.regionNorm === exist.regionNorm;
    if (nameRegionHit) {
      hits.push(levelHit('L4', identity, exist, row.id));
    }
    // L5：仅当无精确键命中时才评估相似度（命中即停止在最高级）
    const exactHit = hits.length > 0;
    const similarity = nameSimilarity(identity.nameNorm, exist.nameNorm);
    if (!exactHit && identity.nameNorm && exist.nameNorm && identity.regionNorm &&
        identity.regionNorm === exist.regionNorm && similarity >= config.similarityThreshold) {
      hits.push(levelHit('L5', identity, exist, row.id, similarity));
    }

    if (hits.length === 0) continue;
    const hasL3 = hits.some((h) => h.ruleLevel === 'L3');
    const hasL4 = hits.some((h) => h.ruleLevel === 'L4');
    let primary: LeadDuplicateMatch;
    if (hasL3 && hasL4) {
      // 决议 #7：L3+L4 多信号一致 → 升级高置信（自动合并），组合结果作为该条主匹配
      const combo = levelHit('L4', identity, exist, row.id);
      combo.confidence = 'high';
      combo.basis = `多信号一致：联系方式与名称/地区同时命中（${contactOverlap.join('、')} + ${identity.nameNorm}）`;
      hits.push(combo);
      primary = combo;
    } else {
      hits.sort((a, b) => LEVEL_ORDER.indexOf(a.ruleLevel) - LEVEL_ORDER.indexOf(b.ruleLevel));
      primary = hits[0];
    }
    perLead.push(primary);
  }

  if (perLead.length === 0) {
    return { match: null, disposition: null, identity, all: [] };
  }
  perLead.sort((a, b) => LEVEL_ORDER.indexOf(a.ruleLevel) - LEVEL_ORDER.indexOf(b.ruleLevel));
  const match = perLead[0];
  return { match, disposition: dispositionOf(match), identity, all: perLead };
}
