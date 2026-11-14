/**
 * FR-E9 重复检测引擎单测（T-E9-004，设计：docs/需求/6-线索去重.html §三/§四）。
 * 覆盖：L1~L5 分级命中与处置、L3+L4 多信号组合升级（决议 #7）、多候选取最高级、
 * 已合并记录不作为匹配目标、身份键构建与存量现算兜底、相似度函数、未校准占位标注。
 */
import { describe, it, expect } from 'vitest';
import {
  leadDedupCheck,
  buildCandidateIdentity,
  identityOfExistingLead,
  nameSimilarity,
  dispositionOf,
  DEFAULT_DEDUP_RULE_CONFIG,
} from '../../client/shared/lead-dedup';
import type { DedupExistingLead } from '../../client/shared/lead-dedup';
import type { LeadCandidate } from '../../client/shared/contract';

const candidate = (over: Partial<LeadCandidate> = {}): LeadCandidate => ({
  company: '佛山某某陶瓷有限公司',
  contacts: ['13800138000'],
  region: '佛山',
  signals: ['采购'],
  evidence: '证据原文',
  url: 'https://example.com/p1',
  hits: 1,
  ...over,
});

const existing = (over: Partial<DedupExistingLead> = {}): DedupExistingLead => ({
  id: 'lead-1',
  name: '佛山某某陶瓷',
  phone: '',
  ...over,
});

describe('分级命中与处置（ADR-0008）', () => {
  it('L1 信用代码精确一致 → 自动合并（高置信）', () => {
    const r = leadDedupCheck(
      { candidate: candidate(), creditCode: '91440600MA5E1234AB' },
      [existing({ identity: { creditCode: '91440600MA5E1234AB' } })]
    );
    expect(r.match!.ruleLevel).toBe('L1');
    expect(r.match!.confidence).toBe('high');
    expect(r.match!.basis).toContain('信用代码');
    expect(r.disposition).toBe('auto-merge');
    expect(dispositionOf(r.match!)).toBe('auto-merge');
  });

  it('L2 官网域名一致（去 www）→ 自动合并', () => {
    const r = leadDedupCheck(
      { candidate: candidate(), website: 'https://www.example-ceramic.com/about' },
      [existing({ identity: { websiteHost: 'example-ceramic.com' } })]
    );
    expect(r.match!.ruleLevel).toBe('L2');
    expect(r.disposition).toBe('auto-merge');
  });

  it('L3 联系方式单独命中 → 复核（中置信）', () => {
    const r = leadDedupCheck(
      { candidate: candidate({ company: '完全不同名字的公司', region: '广州' }) },
      [existing({ identity: { phones: ['13800138000'] } })]
    );
    expect(r.match!.ruleLevel).toBe('L3');
    expect(r.match!.confidence).toBe('medium');
    expect(r.disposition).toBe('review');
  });

  it('L3+L4 同记录命中 → 多信号升级自动合并（决议 #7）', () => {
    const r = leadDedupCheck(
      { candidate: candidate() },
      [existing({ identity: { phones: ['13800138000'], nameNorm: '佛山某某陶瓷', regionNorm: '佛山' } })]
    );
    expect(r.match!.confidence).toBe('high');
    expect(r.match!.basis).toContain('多信号一致');
    expect(r.disposition).toBe('auto-merge');
  });

  it('L4 名称+地区归一一致（无联系方式）→ 复核', () => {
    const r = leadDedupCheck(
      { candidate: candidate({ contacts: [] }) },
      [existing({ identity: { nameNorm: '佛山某某陶瓷', regionNorm: '佛山' } })]
    );
    expect(r.match!.ruleLevel).toBe('L4');
    expect(r.match!.confidence).toBe('medium');
    expect(r.disposition).toBe('review');
  });

  it('L4 地区为空不构成命中（辅助信号缺位不误判）', () => {
    const r = leadDedupCheck(
      { candidate: candidate({ contacts: [] }) },
      [existing({ identity: { nameNorm: '佛山某某陶瓷', regionNorm: '' } })]
    );
    expect(r.match).toBeNull();
    expect(r.disposition).toBeNull();
    expect(r.all).toHaveLength(0);
  });

  it('L5 相似度达标 → 一律复核（低置信），并带相似度分值', () => {
    const r = leadDedupCheck(
      { candidate: candidate({ company: '佛山某某陶瓷股份公司', contacts: [] }) },
      [existing({ identity: { nameNorm: '佛山某某陶瓷', regionNorm: '佛山' } })]
    );
    // 「佛山某某陶瓷股份公司」归一后 = 佛山某某陶瓷 → L4 而非 L5；换成不完全同名才走 L5
    expect(r.match!.ruleLevel).toBe('L4');

    const r2 = leadDedupCheck(
      { candidate: candidate({ company: '佛山某某陶瓷厂', contacts: [] }) },
      [existing({ identity: { nameNorm: '佛山某某陶瓷', regionNorm: '佛山' } })]
    );
    expect(r2.match!.ruleLevel).toBe('L5');
    expect(r2.match!.confidence).toBe('low');
    expect(r2.disposition).toBe('review');
    expect(r2.match!.similarity).toBeGreaterThanOrEqual(DEFAULT_DEDUP_RULE_CONFIG.similarityThreshold);
  });

  it('L5 低于阈值不命中', () => {
    const r = leadDedupCheck(
      { candidate: candidate({ company: '佛山某某建材总厂', contacts: [] }) },
      [existing({ identity: { nameNorm: '陶瓷', regionNorm: '佛山' } })]
    );
    expect(r.match).toBeNull();
  });
});

describe('多候选与过滤', () => {
  it('多候选同时命中取最高级为主匹配，全部落档 all', () => {
    const r = leadDedupCheck(
      { candidate: candidate(), website: 'https://www.example.com/about' },
      [
        existing({ id: 'lead-l5', identity: { nameNorm: '佛山某某陶瓷厂', regionNorm: '佛山' } }),
        existing({ id: 'lead-l2', identity: { websiteHost: 'example.com' } }),
      ]
    );
    expect(r.match!.matchedLeadId).toBe('lead-l2');
    expect(r.match!.ruleLevel).toBe('L2');
    expect(r.all).toHaveLength(2);
    expect(r.all.map((m) => m.ruleLevel)).toEqual(['L2', 'L5']);
  });

  it('已合并（mergedInto 非空）的记录不作为匹配目标', () => {
    const r = leadDedupCheck(
      { candidate: candidate(), creditCode: '91440600MA5E1234AB' },
      [existing({ mergedInto: 'lead-master', identity: { creditCode: '91440600MA5E1234AB' } })]
    );
    expect(r.match).toBeNull();
    expect(r.disposition).toBeNull();
  });
});

describe('身份键构建与兜底', () => {
  it('buildCandidateIdentity：联系方式分流（电话/邮箱）、全半角与后缀剥离、域名归一', () => {
    const idn = buildCandidateIdentity({
      candidate: candidate({
        company: 'ＡＢＣ（中国）陶瓷股份有限公司',
        contacts: [' Sales@Example.com ', '138-0013-8000', 'wx:abc'],
        region: '佛山市',
      }),
      creditCode: '91440600ma5e1234ab',
      website: 'http://www.AbC.cn:8080/x',
    });
    expect(idn.creditCode).toBe('91440600MA5E1234AB');
    expect(idn.websiteHost).toBe('abc.cn');
    expect(idn.phones).toEqual(['13800138000']);
    expect(idn.emails).toEqual(['sales@example.com']);
    expect(idn.nameNorm).toBe('abc中国陶瓷');
    expect(idn.regionNorm).toBe('佛山');
  });

  it('identityOfExistingLead：identity 列优先，空缺从行字段现算（存量行兜底）', () => {
    const fromIdentity = identityOfExistingLead(
      existing({ name: '会被覆盖的名字', phone: '075786138000', identity: { nameNorm: '已存键', phones: ['13800138000'] } })
    );
    expect(fromIdentity.nameNorm).toBe('已存键');
    expect(fromIdentity.phones).toEqual(['13800138000']);

    const fallback = identityOfExistingLead(existing({ name: '佛山某某陶瓷有限公司', phone: '13800138000' }));
    expect(fallback.nameNorm).toBe('佛山某某陶瓷');
    expect(fallback.phones).toEqual(['13800138000']);
    expect(fallback.regionNorm).toBe('');
  });

  it('未校准占位：规则版本号 + calibrated=false（ADR-0008）', () => {
    expect(DEFAULT_DEDUP_RULE_CONFIG.calibrated).toBe(false);
    expect(DEFAULT_DEDUP_RULE_CONFIG.ruleVersion).toContain('uncalibrated');
    expect(DEFAULT_DEDUP_RULE_CONFIG.similarityThreshold).toBe(0.85);
  });
});

describe('nameSimilarity', () => {
  it('完全一致 = 1；空串 = 0；部分相似介于中间', () => {
    expect(nameSimilarity('abc', 'abc')).toBe(1);
    expect(nameSimilarity('', 'abc')).toBe(0);
    const sim = nameSimilarity('佛山某某陶瓷总厂', '佛山某某陶瓷');
    expect(sim).toBeGreaterThan(0.7);
    expect(sim).toBeLessThan(1);
  });
});
