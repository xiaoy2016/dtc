/**
 * T-07-006（ADR-0017）：AI 管线分阶段落库与派生重算。
 * 覆盖：process_version 落库（digest 构建 ruleVer / 摘要挂载 model+promptVer）、
 *       b2b:digestRecompute 单阶段重跑（同 id UPSERT + summarized 流水）、
 *       派生可重算验证（删摘要后凭 blocks 重建）、原始内容缺失拒绝、Key 未配置拒绝。
 */
import { describe, it, expect, beforeEach, vi, afterAll } from 'vitest';
import './helpers/mock-electron';

const chatMock = vi.hoisted(() => ({
  impl: null as null | (() => Promise<{ text: string }>),
  calls: [] as unknown[],
}));
vi.mock('../../client/services/llm', () => ({
  chat: (req: unknown) => {
    chatMock.calls.push(req);
    if (chatMock.impl) return chatMock.impl(req);
    return Promise.resolve({ text: '', usage: {} });
  },
  __llmMockForTests: true,
}));

import { getDb } from '../../client/services/sqlite';
import { latestVersion } from '../../client/services/db/migrations';
import { b2bDigestInsert, b2bDigestGet } from '../../client/services/db/b2b-tables';
import { DIGEST_RULE_VER, attachSummary, queryLogs } from '../../client/services/browse-logger';
import { digestRecompute } from '../../client/services/b2b-v3';
import { secureSet, secureRemove } from '../../client/services/secure-store';
import { SECURE_KEY } from '../../client/shared/secure-keys';
import { PROMPT_VER } from '../../client/services/b2b/ai-summarizer';

const AI = { provider: 'deepseek' as const, model: 'test-model' };

const okResp = () => ({
  text: JSON.stringify({
    summaries: [{
      digestId: 'dg-r1',
      saw: '一家铝型材制造商的主页',
      found: ['该公司经营范围包括铝型材定制'],
      summary: '与 ICP 相关，建议跟进',
      relevance: 'relevant',
      relevanceScore: 85,
      confidence: 0.9,
    }],
  }),
  usage: { promptTokens: 100, completionTokens: 50 },
});

function seedDigest(id: string, opts?: { withBlocks?: boolean }): string {
  b2bDigestInsert({
    id,
    url: 'https://a.example/company',
    urlHash: `hash-${id}`,
    title: '某公司主页',
    headings: ['About Us'],
    blocks: opts?.withBlocks === false ? [] : ['We manufacture aluminum profiles for 20 years.'],
    entities: { companies: ['某公司'], regions: [], dates: [], amounts: [] },
    keywordsHit: ['铝型材'],
    relevancePre: 3,
    processVersion: { ruleVer: DIGEST_RULE_VER },
    createdAt: new Date().toISOString(),
  });
  return id;
}

beforeEach(() => {
  const d = getDb();
  d.exec('DELETE FROM b2b_page_digests; DELETE FROM b2b_browse_logs;');
  chatMock.impl = null;
  chatMock.calls = [];
});

afterAll(() => {
  try { (getDb() as any).close(); } catch { /* 忽略 */ }
});

describe('process_version 落库（ADR-0017）', () => {
  it('digest 构建即记录 ruleVer；摘要挂载记录 model+promptVer', () => {
    const id = seedDigest('dg-r1');
    const before = b2bDigestGet(id)!;
    expect(before.processVersion).toEqual({ ruleVer: DIGEST_RULE_VER });

    attachSummary(id, { relevance: 'high' }, { model: 'test-model', promptVer: PROMPT_VER });
    const after = b2bDigestGet(id)!;
    expect(after.processVersion).toEqual({ model: 'test-model', promptVer: PROMPT_VER, ruleVer: DIGEST_RULE_VER });
  });

  it('迁移 v2：存量库（无 process_version 列）补列，新库基线自带', () => {
    // getDb 启动链已跑 v1+v2：当前库必有列
    const cols = (getDb() as any)
      .prepare('PRAGMA table_info(b2b_page_digests)')
      .all()
      .map((c: { name: string }) => c.name);
    expect(cols).toContain('process_version');
    // 版本随迁移注册表增长（v2 补列、v3 audit_log…），动态对齐 latestVersion
    expect((getDb() as any).pragma('user_version', { simple: true })).toBe(latestVersion());
  });
});

describe('digestRecompute 单阶段重跑', () => {
  it('派生可重算：删摘要后凭 blocks 重建，同 id UPSERT 不新建行，追加 summarized 流水', async () => {
    const id = seedDigest('dg-r1');
    chatMock.impl = async () => okResp();
    await secureSet(SECURE_KEY.aiApiKey, 'sk-test');

    const r = await digestRecompute(id, AI);

    expect(r.summary.relevance).toBe('relevant');
    expect(r.processVersion).toEqual({ model: 'test-model', promptVer: PROMPT_VER, ruleVer: DIGEST_RULE_VER });

    const d = getDb();
    const rows = d.prepare('SELECT COUNT(*) AS c FROM b2b_page_digests').get() as { c: number };
    expect(rows.c).toBe(1); // UPSERT：不新建 digest 行
    const updated = b2bDigestGet(id)!;
    expect((updated.summary as { relevance: string }).relevance).toBe('relevant');
    expect(updated.processVersion?.model).toBe('test-model');

    // 重算流水
    const { items } = queryLogs({ action: 'summarized', limit: 10 });
    expect(items.length).toBe(1);
    expect(items[0].url).toBe('https://a.example/company');
  });

  it('重复重跑：摘要被替换（幂等 UPSERT），每次留流水', async () => {
    const id = seedDigest('dg-r1');
    chatMock.impl = async () => okResp();
    await secureSet(SECURE_KEY.aiApiKey, 'sk-test');
    await digestRecompute(id, AI);
    await digestRecompute(id, AI);
    const d = getDb();
    expect((d.prepare('SELECT COUNT(*) AS c FROM b2b_page_digests').get() as { c: number }).c).toBe(1);
    const { total } = queryLogs({ action: 'summarized', limit: 10 });
    expect(total).toBe(2);
  });

  it('原始内容缺失（blocks 空）拒绝重算——超出可重算窗口', async () => {
    const id = seedDigest('dg-empty', { withBlocks: false });
    await expect(digestRecompute(id, AI)).rejects.toThrow(/blocks|可重算窗口/);
    expect(b2bDigestGet(id)!.summary).toBeUndefined();
    expect(queryLogs({ action: 'summarized', limit: 10 }).total).toBe(0);
  });

  it('AI Key 未配置拒绝重算', async () => {
    const id = seedDigest('dg-nokey');
    await secureRemove(SECURE_KEY.aiApiKey); // 前序用例可能已写入
    await expect(digestRecompute(id, AI)).rejects.toThrow(/AI Key/);
  });

  it('digest 不存在拒绝', async () => {
    await expect(digestRecompute('no-such', AI)).rejects.toThrow(/不存在/);
  });
});
