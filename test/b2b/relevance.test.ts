/**
 * WP-07：弱关联相关性与放弃策略单测（T-07-016..021/038/039 + 入库规则）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './helpers/mock-electron';
import { getDb } from '../../electron/services/sqlite';
import { relevancePreScore } from '../../electron/services/b2b/reader/digest-builder';
import { buildCompanyRows } from '../../electron/services/b2b';
import { b2bCompanyUpsertBatch, b2bCompanyList } from '../../electron/services/sqlite';

const goldenPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'golden',
  'relevance-cases.json'
);
const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as {
  cases: Array<{ name: string; text: string; keywords: string[]; expect: 'relevant' | 'partial' | 'noise' }>;
};

const bandOf = (score: number): 'relevant' | 'partial' | 'noise' =>
  score >= 70 ? 'relevant' : score >= 40 ? 'partial' : 'noise';

describe('T-07-038/039 golden 案例库（本地预分带）', () => {
  for (const c of golden.cases) {
    it(c.name, () => {
      const { score } = relevancePreScore(c.text, c.keywords);
      expect(bandOf(score)).toBe(c.expect);
    });
  }
});

describe('T-07-017 误杀回归：真实企业线索不被本地分误杀至不可见', () => {
  it('AI relevant 标签优先于本地低分（T-07-020）', () => {
    const icp = {
      id: 'icp1', industry: '', productLine: '', keywords: [], regions: [],
      sizeHint: '', rawInput: '', createdAt: '',
    };
    const { rows } = buildCompanyRows(
      [{ title: '佛山市凯锐工具制造厂', url: 'https://x/', company: '', region: '' }],
      { type: 'media', url: 'https://x/' },
      icp,
      { relevance: 'relevant' } // AI 标签：本地无关键词命中也入库
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].relevance).toBe('relevant');
  });
});

describe('入库规则（T-07-005..007）', () => {
  const icp = {
    id: 'icp1', industry: '', productLine: '', keywords: [], regions: [],
    sizeHint: '', rawInput: '', createdAt: '',
  };
  const entry = { title: '东莞市华信五金制品有限公司', url: 'https://x/', company: '', region: '' };

  it('T-07-005：noise → 放弃入库（0 行）', () => {
    const { rows } = buildCompanyRows([entry], { type: 'media', url: 'https://x/' }, icp, { relevance: 'noise' });
    expect(rows).toHaveLength(0);
  });

  it('T-07-006：partial → 评分夹取 [2,5]，relevance 透传', () => {
    const { rows } = buildCompanyRows(
      [{ ...entry, title: '某市智能制造装备采购公告 中标' }],
      { type: 'bid', url: 'https://x/' },
      icp,
      { relevance: 'partial' } // 信号 bid+3 → 原始 4+1(URL)=5 → 夹取后仍 5
    );
    expect(rows[0].relevance).toBe('partial');
    expect(rows[0].score).toBeGreaterThanOrEqual(2);
    expect(rows[0].score).toBeLessThanOrEqual(5);
  });

  it('partial 低分企业（无信号）抬到 2 分保底', () => {
    const { rows } = buildCompanyRows([entry], { type: 'media', url: '' }, icp, { relevance: 'partial' });
    expect(rows[0].score).toBe(2);
  });

  it('T-07-027/028 迁移：relevance 列存在且可 roundtrip', () => {
    getDb().exec('DELETE FROM b2b_companies;');
    const row = {
      id: 'c1', icpId: 'icp1', name: '华信公司', dedupeKey: '华信::media', source: 'media' as const,
      sourceUrl: 'https://x/', website: '', region: '', scale: '', signals: [],
      score: 3, status: 'New' as const, firstSeenAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      relevance: 'partial' as const, relevanceScore: 45, logId: 'bl_1',
    };
    b2bCompanyUpsertBatch([row]);
    const listed = b2bCompanyList({ includePartial: true });
    expect(listed[0].relevance).toBe('partial');
    expect(listed[0].relevanceScore).toBe(45);
    expect(listed[0].logId).toBe('bl_1');
  });

  it('T-07-029：partial 默认隐藏，includePartial 打开可见', () => {
    getDb().exec('DELETE FROM b2b_companies;');
    const mk = (id: string, relevance: 'relevant' | 'partial' | undefined) => ({
      id, icpId: 'icp1', name: `公司${id}`, dedupeKey: `k${id}`, source: 'media' as const,
      sourceUrl: '', website: '', region: '', scale: '', signals: [],
      score: 3, status: 'New' as const, firstSeenAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), relevance,
    });
    b2bCompanyUpsertBatch([mk('a', 'relevant'), mk('b', 'partial'), mk('c', undefined)]);
    expect(b2bCompanyList({}).map((r) => r.id).sort()).toEqual(['a', 'c']); // partial 隐藏
    expect(b2bCompanyList({ includePartial: true })).toHaveLength(3);
  });
});
