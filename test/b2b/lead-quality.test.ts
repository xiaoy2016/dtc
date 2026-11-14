/**
 * FR-E8 线索质量规则引擎单测（T-E8-003，设计：docs/需求/5-线索质量设计.html）。
 * 覆盖：六维打分与扣分可解释、等权占位配置、ICP 相关性判定、联系方式三级判定、
 * 时效性分档与 unknown 不虚构、证据完整度门槛、占位版不虚构元数据。
 */
import { describe, it, expect, vi } from 'vitest';
import './helpers/mock-electron';

const chatMock = vi.hoisted(() => ({
  impl: null as null | ((req: unknown) => Promise<string>),
  calls: [] as unknown[],
}));
vi.mock('../../frontend/services/llm', () => ({
  chatText: (req: unknown) => {
    chatMock.calls.push(req);
    if (chatMock.impl) return chatMock.impl(req);
    return Promise.resolve('{}');
  },
}));

import {
  evaluateQuality,
  aiEvaluateQuality,
  AI_QUALITY_PROMPT_VERSION,
  DEFAULT_QUALITY_RULE_CONFIG,
  type LeadQualityRuleConfig,
} from '../../frontend/services/lead-quality';
import type { LeadCandidate } from '../../client/shared/contract';

const NOW = new Date('2026-11-14T00:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const baseCandidate: LeadCandidate = {
  company: '佛山某某陶瓷有限公司',
  contacts: ['13800138000'],
  region: '佛山',
  signals: ['采购'],
  evidence: '该公司发布采购瓷砖原料需求…',
  url: 'https://example.com/post/1',
  hits: 2,
};

const dim = (r: ReturnType<typeof evaluateQuality>, key: string) =>
  r.dimensions.find((d) => d.key === key)!;

describe('默认配置（ADR-0006 等权占位）', () => {
  it('六维等权且求和为 1，ruleVersion 显式标注未校准', () => {
    const w = DEFAULT_QUALITY_RULE_CONFIG.weights;
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1);
    expect(Object.keys(w).sort()).toEqual(
      ['contact', 'evidence', 'freshness', 'relevance', 'signal', 'subject'].sort()
    );
    expect(DEFAULT_QUALITY_RULE_CONFIG.calibrated).toBe(false);
    expect(DEFAULT_QUALITY_RULE_CONFIG.ruleVersion).toContain('uncalibrated');
  });
});

describe('六维判定', () => {
  it('空候选全维零分或中性，且每维都有可解释扣分', () => {
    const empty: LeadCandidate = {
      company: '', contacts: [], region: '', signals: [], evidence: '', url: '', hits: 0,
    };
    const r = evaluateQuality({ candidate: empty }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(dim(r, 'subject').score).toBe(0);
    expect(dim(r, 'subject').deductions).toContain('缺少公司名，主体不可核验');
    expect(dim(r, 'signal').score).toBe(0);
    expect(dim(r, 'contact').score).toBe(0);
    expect(dim(r, 'evidence').score).toBe(0);
    expect(dim(r, 'evidence').deductions).toContain('缺原文片段，不进正式线索表');
    expect(dim(r, 'freshness').deductions).toContain('无法判断采集时间（unknown，不虚构）');
    expect(r.ruleVersion).toBe('rule-v0-uncalibrated');
    expect(r.judgeSource).toBe('rule');
  });

  it('完整候选高分且命中信号入列表', () => {
    const r = evaluateQuality(
      { candidate: baseCandidate, observedAt: daysAgo(3) },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    expect(dim(r, 'subject').score).toBe(100);
    expect(dim(r, 'subject').signals).toContain('公司名已抽取');
    expect(dim(r, 'signal').signals).toContain('需求信号：采购');
    expect(dim(r, 'contact').signals).toContain('联系方式格式有效');
    expect(dim(r, 'freshness').score).toBe(90);
    expect(dim(r, 'evidence').signals).toContain('证据链完整（原文片段 + 来源 URL）');
    expect(r.total).toBeGreaterThan(60);
    expect(r.evidenceRefs).toEqual(['https://example.com/post/1']);
  });

  it('主体维度：仅公司名无 URL 且单次命中 → 50 分', () => {
    const r = evaluateQuality(
      { candidate: { ...baseCandidate, url: '', hits: 1 } },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    expect(dim(r, 'subject').score).toBe(50);
  });
});

describe('业务相关性（ICP）', () => {
  it('ICP 未配置 → 中性 50 分并明示未判定', () => {
    const r = evaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(dim(r, 'relevance').score).toBe(50);
    expect(dim(r, 'relevance').deductions).toContain('ICP 未配置，相关性未判定');
  });

  it('关键词命中数分档（0 命中 / 1~2 命中 / ≥3 命中）+ 区域加分', () => {
    const config: LeadQualityRuleConfig = {
      ...DEFAULT_QUALITY_RULE_CONFIG,
      icp: { keywords: ['陶瓷', '瓷砖', '原料', '建材'], regions: ['佛山'] },
    };
    const none = evaluateQuality(
      { candidate: { ...baseCandidate, company: '某制造有限公司', region: '东莞', evidence: '无关内容' } },
      config,
      NOW
    );
    expect(dim(none, 'relevance').score).toBe(20);
    expect(dim(none, 'relevance').deductions).toContain('无 ICP 关键词命中');

    const some = evaluateQuality(
      { candidate: { ...baseCandidate, company: '某制造有限公司', region: '东莞', evidence: '采购瓷砖与原料' } },
      config,
      NOW
    );
    expect(dim(some, 'relevance').score).toBe(60);
    expect(dim(some, 'relevance').signals[0]).toContain('瓷砖');

    const many = evaluateQuality(
      { candidate: { ...baseCandidate, evidence: '陶瓷瓷砖原料建材全部命中' } },
      config,
      NOW
    );
    expect(dim(many, 'relevance').score).toBe(95); // 85 + 区域命中 10

    const regionOnly = evaluateQuality(
      { candidate: { ...baseCandidate, evidence: '采购瓷砖' } },
      config,
      NOW
    );
    expect(dim(regionOnly, 'relevance').score).toBe(70); // 60 + 区域命中 10
  });
});

describe('联系方式可信度三级', () => {
  it('仅文本出现（未过格式校验）→ 40 分并明示校验不等于真实可用', () => {
    const r = evaluateQuality(
      { candidate: { ...baseCandidate, contacts: ['王经理 微信 wyj123'] } },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    expect(dim(r, 'contact').score).toBe(40);
    expect(dim(r, 'contact').deductions).toContain('联系方式仅文本出现，未通过格式校验（校验≠真实可用）');
  });

  it('多个格式有效联系方式 → 90 分', () => {
    const r = evaluateQuality(
      { candidate: { ...baseCandidate, contacts: ['13800138000', 'a@b.com'] } },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    expect(dim(r, 'contact').score).toBe(90);
  });
});

describe('时效性分档', () => {
  const run = (observedAt?: string) =>
    evaluateQuality({ candidate: baseCandidate, observedAt }, DEFAULT_QUALITY_RULE_CONFIG, NOW);

  it('7 天内 90 / 30 天内 70 / 90 天内 40 / 更早 20', () => {
    expect(dim(run(daysAgo(7)), 'freshness').score).toBe(90);
    expect(dim(run(daysAgo(30)), 'freshness').score).toBe(70);
    expect(dim(run(daysAgo(90)), 'freshness').score).toBe(40);
    expect(dim(run(daysAgo(91)), 'freshness').score).toBe(20);
  });

  it('非法时间串按 unknown 处理，不虚构', () => {
    const r = run('not-a-date');
    expect(dim(r, 'freshness').score).toBe(50);
    expect(dim(r, 'freshness').deductions).toContain('无法判断采集时间（unknown，不虚构）');
  });
});

describe('总分与证据引用', () => {
  it('总分 = 六维等权加权平均（四舍五入）', () => {
    const r = evaluateQuality(
      { candidate: baseCandidate, observedAt: daysAgo(3) },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    const avg = r.dimensions.reduce((a, d) => a + d.score * d.weight, 0);
    expect(r.total).toBe(Math.round(avg));
  });

  it('无来源 URL 时 evidenceRefs 为空，不为凑数虚构', () => {
    const r = evaluateQuality(
      { candidate: { ...baseCandidate, url: '', evidence: 'x' } },
      DEFAULT_QUALITY_RULE_CONFIG,
      NOW
    );
    expect(r.evidenceRefs).toEqual([]);
    expect(dim(r, 'evidence').deductions).toContain('缺来源 URL，证据链不完整');
  });
});

describe('AI 评分双轨留痕（T-E8-004）', () => {
  const aiOk = JSON.stringify({
    total: 82,
    dimensions: [
      { key: 'subject', score: 80, signals: ['公司名与页面内容一致'], deductions: [] },
      { key: 'relevance', score: 90, signals: ['瓷砖采购与 ICP 匹配'], deductions: [] },
      { key: 'signal', score: 85, signals: ['明确采购需求'], deductions: [] },
      { key: 'contact', score: 70, signals: ['电话格式有效'], deductions: [] },
      { key: 'freshness', score: 90, signals: ['信息新鲜'], deductions: [] },
      { key: 'evidence', score: 75, signals: ['带原文片段'], deductions: [] },
    ],
  });

  it('正常输出：judgeSource=ai，ruleVersion 独立，六维齐全，total 采信', async () => {
    chatMock.impl = () => Promise.resolve(aiOk);
    const r = await aiEvaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(r).not.toBeNull();
    expect(r!.judgeSource).toBe('ai');
    expect(r!.ruleVersion).toBe(AI_QUALITY_PROMPT_VERSION);
    expect(r!.total).toBe(82);
    expect(r!.dimensions).toHaveLength(6);
    expect(dim(r!, 'signal').signals).toContain('明确采购需求');
    expect(r!.evidenceRefs).toEqual(['https://example.com/post/1']);
    // 双轨不混写：ai 轨与 rule 轨版本号不同、来源不同
    const ruleR = evaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(ruleR.judgeSource).not.toBe(r!.judgeSource);
    expect(ruleR.ruleVersion).not.toBe(r!.ruleVersion);
  });

  it('畸形输出（非 JSON / 缺 dimensions）整体丢弃返回 null，不做部分采信', async () => {
    chatMock.impl = () => Promise.resolve('抱歉，我无法评估这条线索。');
    expect(await aiEvaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW)).toBeNull();

    chatMock.impl = () => Promise.resolve(JSON.stringify({ total: 80 }));
    expect(await aiEvaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW)).toBeNull();
  });

  it('AI 漏评某维度 → 该维 0 分并明示「AI 未评估此维度」', async () => {
    const missing = JSON.stringify({
      total: 60,
      dimensions: [
        { key: 'subject', score: 70, signals: [], deductions: [] },
        { key: 'relevance', score: 70, signals: [], deductions: [] },
        { key: 'signal', score: 70, signals: [], deductions: [] },
        { key: 'contact', score: 70, signals: [], deductions: [] },
        { key: 'evidence', score: 70, signals: [], deductions: [] },
      ],
    });
    chatMock.impl = () => Promise.resolve(missing);
    const r = await aiEvaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(dim(r!, 'freshness').score).toBe(0);
    expect(dim(r!, 'freshness').deductions).toContain('AI 未评估此维度');
  });

  it('防御性限幅：score/total 越界钳制 0~100，数组条目截断', async () => {
    const wild = JSON.stringify({
      total: 150,
      dimensions: [
        { key: 'subject', score: 999, signals: Array.from({ length: 20 }, (_, i) => `s${i}`), deductions: 'not-an-array' },
        { key: 'relevance', score: -5, signals: [], deductions: [] },
        { key: 'signal', score: 50, signals: [], deductions: [] },
        { key: 'contact', score: 50, signals: [], deductions: [] },
        { key: 'freshness', score: 50, signals: [], deductions: [] },
        { key: 'evidence', score: 50, signals: [], deductions: [] },
      ],
    });
    chatMock.impl = () => Promise.resolve(wild);
    const r = await aiEvaluateQuality({ candidate: baseCandidate }, DEFAULT_QUALITY_RULE_CONFIG, NOW);
    expect(dim(r!, 'subject').score).toBe(100);
    expect(dim(r!, 'relevance').score).toBe(0);
    expect(r!.total).toBe(100);
    expect(dim(r!, 'subject').signals).toHaveLength(8);
    expect(dim(r!, 'subject').deductions).toEqual([]); // 非数组被丢弃，不虚构扣分
  });
});
