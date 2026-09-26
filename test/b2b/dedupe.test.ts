/**
 * WP-11 T-11-006..010/016：跨类型归一去重单测。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bCompanyUpsertBatch, b2bCompanyList, type B2bCompanyRow } from '../../electron/services/sqlite';

const mk = (id: string, over: Partial<B2bCompanyRow> = {}): B2bCompanyRow => ({
  id,
  icpId: 'icp1',
  name: '东莞市华信五金制品有限公司',
  dedupeKey: `东莞市华信五金制品有限公司::media`,
  dedupeNorm: '东莞市华信五金制品有限公司',
  source: 'media',
  sourceUrl: 'https://douyin.com/x',
  website: '',
  region: '广东',
  scale: '',
  signals: [],
  score: 3,
  status: 'New',
  firstSeenAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  getDb().exec('DELETE FROM b2b_companies;');
});

describe('T-11-008 跨类型归一合并', () => {
  it('同一企业 bid + media 两次入库只保留 1 行', () => {
    b2bCompanyUpsertBatch([mk('m1', { source: 'media', dedupeKey: '东莞市华信五金制品有限公司::media' })]);
    const r2 = b2bCompanyUpsertBatch([
      mk('b1', {
        source: 'bid',
        dedupeKey: '东莞市华信五金制品有限公司::bid',
        signals: ['bid'],
        score: 6,
        sourceUrl: 'https://ccgp.gov.cn/z',
      }),
    ]);
    expect(r2.created).toBe(0);
    expect(r2.deduped).toBe(1);
    const all = b2bCompanyList({});
    expect(all).toHaveLength(1);
    expect(all[0].signals).toContain('bid'); // 信号并集
    expect(all[0].score).toBe(6); // 评分取高
    expect(all[0].sourceUrl).toContain('ccgp'); // 非空字段回填
  });

  it('同 key 重复仍走原 ON CONFLICT 通道（created=0/deduped=1）', () => {
    b2bCompanyUpsertBatch([mk('a1')]);
    const r = b2bCompanyUpsertBatch([mk('a2')]);
    expect(r.created).toBe(0);
    expect(r.deduped).toBe(1);
    expect(b2bCompanyList({})).toHaveLength(1);
  });

  it('不同企业互不干扰', () => {
    b2bCompanyUpsertBatch([
      mk('x1', { dedupeKey: '甲公司::media', dedupeNorm: '甲公司', name: '甲公司' }),
      mk('x2', { dedupeKey: '乙公司::media', dedupeNorm: '乙公司', name: '乙公司' }),
    ]);
    expect(b2bCompanyList({})).toHaveLength(2);
  });

  it('T-11-009 回填：dedupe_norm 为 NULL 的历史行在下次启动补齐（initDb 语义）', () => {
    // 手工造一行 NULL norm（模拟历史数据），再触发与 initDb 相同的补齐逻辑
    getDb()
      .prepare(
        `INSERT INTO b2b_companies (id, icp_id, name, dedupe_key, source, source_url, website, region, scale, signals, score, status, first_seen_at, updated_at)
         VALUES ('legacy', 'icp1', 'legacy公司', 'legacy公司::bid', 'bid', '', '', '', '', '[]', 2, 'New', '2026-01-01', '2026-01-01')`
      )
      .run();
    const rows = getDb().prepare('SELECT id, dedupe_key FROM b2b_companies WHERE dedupe_norm IS NULL').all() as Array<{ id: string; dedupe_key: string }>;
    const upd = getDb().prepare('UPDATE b2b_companies SET dedupe_norm = ? WHERE id = ?');
    for (const r of rows) {
      const i = r.dedupe_key.lastIndexOf('::');
      upd.run(i > 0 ? r.dedupe_key.slice(0, i) : r.dedupe_key, r.id);
    }
    const fixed = getDb().prepare(`SELECT dedupe_norm FROM b2b_companies WHERE id='legacy'`).get() as { dedupe_norm: string };
    expect(fixed.dedupe_norm).toBe('legacy公司');
    // 归一生效：legacy(bid) 与同 norm 新行合并
    b2bCompanyUpsertBatch([mk('m9', { dedupeKey: 'legacy公司::media', dedupeNorm: 'legacy公司', name: 'legacy公司' })]);
    expect(b2bCompanyList({})).toHaveLength(1);
  });
});
