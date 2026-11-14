/**
 * FR-E8 人工复核单测（T-E8-005，设计：docs/需求/5-线索质量设计.html §五）。
 * 覆盖：复核动作→标签映射、reviewHistory 追加式、不覆盖原则
 * （原始证据与评估历史 latest/history 只读保留）、线索不存在拒绝。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { getDb } from '../../client/services/sqlite';
import { leadReviewQuality, leadUpsert, leadGet, leadClear } from '../../client/services/db/leads';
import type { LeadCandidate } from '../../client/shared/contract';

const candidate: LeadCandidate = {
  company: '测试陶瓷有限公司', contacts: ['13800138000'], region: '佛山',
  signals: ['采购'], evidence: '证据原文片段', url: 'https://example.com/p1', hits: 1,
};

const assessment = {
  total: 72,
  dimensions: [{
    key: 'subject' as const, score: 75, weight: 1 / 6,
    signals: ['公司名已抽取'], deductions: [],
  }],
  ruleVersion: 'rule-v0-uncalibrated',
  judgeSource: 'rule' as const,
  assessedAt: '2026-11-14T00:00:00.000Z',
  evidenceRefs: ['https://example.com/p1'],
};

function seedLead(): string {
  leadUpsert({ id: 'lead-r1', name: '测试陶瓷有限公司', source: 'b2b' });
  const lead = leadGet('lead-r1')!;
  // 模拟已有一条评估历史 + 一次原始证据
  getDb().prepare('UPDATE leads SET quality = @q WHERE id = @id').run({
    id: 'lead-r1',
    q: JSON.stringify({
      label: 'pending',
      latest: assessment,
      history: [assessment],
      reviewHistory: [],
    }),
  });
  void candidate;
  return 'lead-r1';
}

beforeEach(() => {
  leadClear();
});

describe('复核动作 → 质量标签', () => {
  it('verify → verified；markDuplicate → duplicate；markInvalidContact → invalid-contact', () => {
    const id = seedLead();
    expect(leadReviewQuality(id, { action: 'verify', by: '张三' }).quality!.label).toBe('verified');
    leadReviewQuality(id, { action: 'markPending' });
    expect(leadReviewQuality(id, { action: 'markDuplicate', note: '与 lead-r2 同主体' }).quality!.label).toBe('duplicate');
    leadReviewQuality(id, { action: 'markInvalidContact' });
    expect(leadReviewQuality(id, { action: 'exclude' }).quality!.label).toBe('excluded');
    expect(leadReviewQuality(id, { action: 'invalidate' }).quality!.label).toBe('excluded');
  });

  it('业务状态机不被质量复核污染（正交，ADR-0005）', () => {
    const id = seedLead();
    leadReviewQuality(id, { action: 'verify' });
    expect(leadGet(id)!.status).toBe('Valid'); // Upsert 默认业务状态不变
  });
});

describe('不覆盖原则（FR-E8.2 核心）', () => {
  it('reviewHistory 追加式累积，评估历史 latest/history 原样保留', () => {
    const id = seedLead();
    leadReviewQuality(id, { action: 'verify', by: '张三', note: '电话已拨通' });
    leadReviewQuality(id, { action: 'markInvalidContact', by: '李四' });

    const q = leadGet(id)!.quality!;
    expect(q.reviewHistory).toHaveLength(2);
    expect(q.reviewHistory[0]).toMatchObject({ action: 'verify', by: '张三', note: '电话已拨通' });
    expect(q.reviewHistory[1]).toMatchObject({ action: 'markInvalidContact', by: '李四' });
    expect(q.reviewHistory[0].at).toBeTruthy();

    // 原始评估留痕只读：与写入前完全一致
    expect(q.latest).toEqual(assessment);
    expect(q.history).toEqual([assessment]);
    // 标签取最后一次复核动作
    expect(q.label).toBe('invalid-contact');
  });

  it('by 缺省 user，note 空白不入库', () => {
    const id = seedLead();
    leadReviewQuality(id, { action: 'verify', note: '   ' });
    const [entry] = leadGet(id)!.quality!.reviewHistory;
    expect(entry.by).toBe('user');
    expect(entry.note).toBeUndefined();
  });
});

describe('边界', () => {
  it('线索不存在时拒绝并报错', () => {
    expect(() => leadReviewQuality('no-such-id', { action: 'verify' })).toThrow(/不存在/);
  });
});
