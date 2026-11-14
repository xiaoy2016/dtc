/**
 * FR-E9 入库网关集成测试（T-E9-005，设计：docs/需求/6-线索去重.html §四/§五）。
 * 覆盖：leadDedupGate 三分流（insert / queued / auto-merged）、软合并事务
 * （字段补空 + fieldSources + 关系迁移 + 质量标签）、三条入库口接线
 * （b2bPushOne/b2bPushToCrm / commentLeadImportAtomic），重复候选不静默建档。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import {
  getDb,
  leadGet,
  leadList,
  leadUpsert,
  leadUpdate,
  leadClear,
  leadDupeList,
  mergeLogList,
  mergeLeadPair,
  ticketInsert,
  contractInsert,
  ticketList,
  contractList,
  commentLeadUpsertBatch,
  commentLeadGet,
  commentLeadImportAtomic,
  b2bCompanyUpsertBatch,
  commentLeadAdvance,
  type B2bCompanyRow,
} from '../../client/services/sqlite';
import { b2bPushOne, b2bPushToCrm } from '../../client/services/b2b/crm-push';
import { leadDedupGate } from '../../client/services/db/lead-gate';
import type { LeadInsert } from '../../client/services/sqlite';

const row = (over: Partial<LeadInsert> = {}): LeadInsert => ({
  id: 'lead-new',
  name: '佛山某某陶瓷有限公司',
  phone: '13800138000',
  source: 'manual',
  grade: 'B',
  demand: '想了解全抛釉产品',
  budget: 5000,
  status: 'Following',
  ...over,
});

beforeEach(() => {
  leadClear();
  const d = getDb();
  d.exec('DELETE FROM lead_dupes');
  d.exec('DELETE FROM merge_log');
  d.exec('DELETE FROM b2b_companies');
  d.exec('DELETE FROM tickets');
  d.exec('DELETE FROM contracts');
  d.exec('DELETE FROM comment_leads');
});

describe('leadDedupGate 三分流', () => {
  it('无命中 → 正常建档，identity 随行落库', () => {
    const r = leadDedupGate({ row: row(), candidate: { company: '佛山某某陶瓷有限公司', contacts: ['13800138000'], region: '佛山', signals: [], evidence: '', url: '', hits: 0 } });
    expect(r.action).toBe('insert');
    expect(r.leadId).toBe('lead-new');

    const lead = leadGet('lead-new')!;
    expect(lead.identity.nameNorm).toBe('佛山某某陶瓷');
    expect(lead.identity.phones).toEqual(['13800138000']);
    expect(lead.identity.regionNorm).toBe('佛山');
  });

  it('L4 命中 → 进复核队列（queued），不静默建档', () => {
    // 存量：同名同地区的正式记录
    leadDedupGate({ row: row({ id: 'lead-master' }), candidate: { company: '佛山某某陶瓷有限公司', contacts: [], region: '佛山', signals: [], evidence: '', url: '', hits: 0 } });

    const r = leadDedupGate({ row: row({ id: 'lead-new' }), candidate: { company: '佛山某某陶瓷有限公司', contacts: [], region: '佛山', signals: [], evidence: '', url: '', hits: 0 } });
    expect(r.action).toBe('queued');
    expect(r.masterId).toBe('lead-master');

    // 不静默建档：可见列表仍只有主记录
    expect(leadList().map((l) => l.id)).toEqual(['lead-master']);
    // 队列落档：候选快照 + 命中明细
    const dupes = leadDupeList({ status: 'pending' });
    expect(dupes).toHaveLength(1);
    expect(dupes[0].matchedLeadId).toBe('lead-master');
    expect(dupes[0].match.ruleLevel).toBe('L4');
    expect(dupes[0].candidate.company).toBe('佛山某某陶瓷有限公司');
  });

  it('L3+L4 多信号 → 自动合并：先建档再并入主记录，dupe 记 merged（自动 ≠ 免追溯）', () => {
    // 存量：同名同地区、带电话的正式记录（identity.phones 由首档检测输入写入）
    leadDedupGate({ row: row({ id: 'lead-master', phone: '', demand: '', budget: 0 }), candidate: { company: '佛山某某陶瓷有限公司', contacts: ['13800138000'], region: '佛山', signals: [], evidence: '', url: '', hits: 0 } });

    const r = leadDedupGate({
      row: row({ id: 'lead-new' }),
      candidate: { company: '佛山某某陶瓷有限公司', contacts: ['13800138000'], region: '佛山', signals: [], evidence: '', url: '', hits: 0 },
    });
    expect(r.action).toBe('auto-merged');
    expect(r.masterId).toBe('lead-master');

    // 被并记录保留行（ADR-0007），指针指向主记录
    const slave = leadGet('lead-new')!;
    expect(slave.mergedInto).toBe('lead-master');
    expect(slave.quality.label).toBe('duplicate');
    // 列表默认只看主记录
    expect(leadList().map((l) => l.id)).toEqual(['lead-master']);

    // 字段补空 + 来源留档
    const master = leadGet('lead-master')!;
    expect(master.phone).toBe('13800138000');
    expect(master.demand).toBe('想了解全抛釉产品');
    const logs = mergeLogList({ masterId: 'lead-master', op: 'merge' });
    expect(logs).toHaveLength(1);
    expect(logs[0].fieldSources).toEqual({ phone: 'lead-new', demand: 'lead-new', budget: 'lead-new' });
    expect(logs[0].dupeId).toBe(r.dupeId);
    // 自动合并路径同样落档 lead_dupes（status=merged）
    expect(leadDupeList({ status: 'merged' }).map((x) => x.id)).toEqual([r.dupeId]);
  });

  it('L2 域名命中（website 输入）→ 自动合并', () => {
    leadUpsert({ id: 'lead-master', name: '某某陶瓷', source: 'manual' });
    leadUpdate('lead-master', { identity: { creditCode: '', websiteHost: 'ceramic-example.com', phones: [], emails: [], nameNorm: '某某陶瓷', regionNorm: '' } });

    const r = leadDedupGate({
      row: row(),
      candidate: { company: '佛山某某陶瓷有限公司', contacts: [], region: '', signals: [], evidence: '', url: '', hits: 0 },
      website: 'https://www.ceramic-example.com/about',
    });
    expect(r.action).toBe('auto-merged');
    expect(r.match!.ruleLevel).toBe('L2');
    expect(leadGet('lead-new')!.mergedInto).toBe('lead-master');
  });
});

describe('mergeLeadPair 软合并事务', () => {
  it('关系指针迁移（tickets/contracts）+ 明细留档；重复合并被拒绝', () => {
    leadUpsert({ id: 'lead-master', name: '主记录', source: 'manual' });
    leadUpsert({ id: 'lead-slave', name: '被并记录', source: 'manual', phone: '13900000000' });
    ticketInsert({ id: 'T1', type: 'Reception', leadId: 'lead-slave', customerName: '被并记录' } as Parameters<typeof ticketInsert>[0]);
    contractInsert({ id: 'CON1', leadId: 'lead-slave', customerName: '被并记录', amount: 1000, status: 'Quoted', items: [] } as Parameters<typeof contractInsert>[0]);

    const entry = mergeLeadPair('lead-master', 'lead-slave');
    expect(entry.fieldSources).toEqual({ phone: 'lead-slave' });
    const moved = entry.relationMoves;
    expect(moved.map((m) => m.table).sort()).toEqual(['contracts', 'tickets']);
    expect(moved.every((m) => m.rows === 1 && m.toLeadId === 'lead-master')).toBe(true);
    expect(ticketList().every((t) => t.leadId === 'lead-master')).toBe(true);
    expect(contractList().every((c) => c.leadId === 'lead-master')).toBe(true);

    const slave = leadGet('lead-slave')!;
    expect(slave.mergedInto).toBe('lead-master');
    expect(slave.quality.label).toBe('duplicate');

    expect(() => mergeLeadPair('lead-master', 'lead-slave')).toThrow(/已被并入/);
    expect(() => mergeLeadPair('lead-master', 'lead-master')).toThrow(/相同/);
  });
});

describe('入库口接线：线索池推 CRM', () => {
  const mkCompany = (id: string, name: string, over: Partial<B2bCompanyRow> = {}): B2bCompanyRow => ({
    id,
    icpId: 'icp1',
    name,
    dedupeKey: `${name}::media`,
    dedupeNorm: name,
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

  it('b2bPushOne：重复候选 deduped=1、企业标记 Imported、CRM 不新增', () => {
    // 先让同名企业入库一次（建立 identity；池级 dedupe_norm = 原始名）
    b2bCompanyUpsertBatch([mkCompany('c1', '东莞华信五金有限公司')]);
    expect(b2bPushOne('c1')).toEqual({ pushed: 1, deduped: 0 });

    // 另一来源的异写名（「公司」后缀差异：池级 norm 不同各留一行；CRM 层 name_norm 归一同键判重）
    b2bCompanyUpsertBatch([mkCompany('c2', '东莞华信五金公司', { dedupeKey: '东莞华信五金公司::bid', source: 'bid' })]);
    const r = b2bPushOne('c2');
    expect(r).toEqual({ pushed: 0, deduped: 1 });
    expect(leadList()).toHaveLength(1); // 不静默建档
    expect(leadDupeList({ status: 'pending' })).toHaveLength(1);
  });

  it('b2bPushToCrm：混合批次 pushed/deduped 分计，全部标记 Imported', () => {
    b2bCompanyUpsertBatch([mkCompany('c1', '东莞华信五金有限公司')]);
    b2bPushOne('c1');
    b2bCompanyUpsertBatch([
      mkCompany('c2', '东莞华信五金公司', { dedupeKey: '东莞华信五金公司::bid', source: 'bid' }),
      mkCompany('c3', '佛山新颖建材有限公司'),
    ]);
    const r = b2bPushToCrm(1);
    expect(r.pushed).toBe(1); // c3 新档
    expect(r.deduped).toBe(1); // c2 重复进队列
    expect(leadList()).toHaveLength(2);
    expect(leadDupeList({ status: 'pending' })).toHaveLength(1);
  });
});

describe('入库口接线：评论线索导入', () => {
  it('commentLeadImportAtomic：未命中照旧建档推进；命中队列时不建档、阶段不推进、轨迹留档', () => {
    const [first] = commentLeadUpsertBatch([
      { platform: 'douyin', sourceType: 'public', authorName: '张老板', commentText: '想咨询瓷砖' },
    ]).records;
    commentLeadAdvance(first.id, 'Contacted'); // 合法迁移：New → Contacted
    const log = { at: new Date().toISOString(), action: 'advance' as const, detail: 'import' };

    // 未命中：建档 + Imported + 回写（候选带电话 → identity.phones 落库）
    const rec1 = commentLeadImportAtomic(first.id, row({ id: 'lead-c1', name: '全新陶瓷公司', phone: '13800138000' }), log);
    expect(rec1.stage).toBe('Imported');
    expect(rec1.importedLeadId).toBe('lead-c1');
    expect(leadGet('lead-c1')).not.toBeNull();

    // 命中：同电话存量 → L3 进复核队列
    const [second] = commentLeadUpsertBatch([
      { platform: 'douyin', sourceType: 'public', authorName: '李老板', commentText: '也想咨询' },
    ]).records;
    const rec2 = commentLeadImportAtomic(second.id, row({ id: 'lead-c2', name: '完全不同名字', phone: '13800138000' }), log);
    expect(rec2.stage).toBe('New'); // 阶段不推进（导入指针暂挂）
    expect(rec2.importedLeadId).toBeNull();
    expect(leadGet('lead-c2')).toBeNull(); // 不静默建档
    const dedupLog = rec2.executionLog[rec2.executionLog.length - 1];
    expect(dedupLog.action).toBe('dedup');
    expect(dedupLog.detail).toBe('dedup:queued');
    expect(dedupLog.result).toContain('L3');
    expect(leadDupeList({ status: 'pending' })).toHaveLength(1);
  });
});
