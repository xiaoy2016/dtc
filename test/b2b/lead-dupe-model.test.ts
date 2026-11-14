/**
 * FR-E9 数据模型单测（T-E9-003，设计：docs/需求/6-线索去重.html §五）。
 * 覆盖：迁移建表/加列、lead_dupes 队列 CRUD 与状态流转、merge_log 追加式、
 * leads 软合并指针与身份键读写、leadList 默认过滤已合并行。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { getDb } from '../../client/services/sqlite';
import { leadUpsert, leadGet, leadList, leadClear, leadUpdate } from '../../client/services/db/leads';
import {
  leadDupeInsert,
  leadDupeList,
  leadDupeGet,
  leadDupeSetStatus,
  mergeLogInsert,
  mergeLogList,
} from '../../client/services/db/lead-dupes';
import type { LeadCandidate } from '../../client/shared/contract';

const candidate: LeadCandidate = {
  company: '重复陶瓷有限公司',
  contacts: ['13800138000'],
  region: '佛山',
  signals: ['采购'],
  evidence: '证据原文',
  url: 'https://example.com/p1',
  hits: 1,
};

const match = {
  ruleLevel: 'L4' as const,
  matchedLeadId: 'lead-master',
  confidence: 'medium' as const,
  basis: 'name_norm 一致且 region 一致',
};

beforeEach(() => {
  leadClear();
  getDb().exec('DELETE FROM lead_dupes');
  getDb().exec('DELETE FROM merge_log');
});

describe('迁移：表与列存在性', () => {
  it('lead_dupes / merge_log 建表，leads 含 merged_into / identity 列', () => {
    const d = getDb();
    const tables = (d.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]).map(
      (r) => r.name
    );
    expect(tables).toContain('lead_dupes');
    expect(tables).toContain('merge_log');

    const cols = (d.prepare('PRAGMA table_info(leads)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('merged_into');
    expect(cols).toContain('identity');
  });
});

describe('lead_dupes 检测队列', () => {
  it('插入 → 列表/单读 round-trip（候选快照与 match 落档）', () => {
    const dupe = leadDupeInsert({ id: 'dupe-1', candidate, matchedLeadId: 'lead-master', match, status: 'pending' });
    expect(dupe.createdAt).toBeTruthy();

    const list = leadDupeList();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'dupe-1', matchedLeadId: 'lead-master' });
    expect(list[0].candidate).toEqual(candidate);
    expect(list[0].match).toEqual(match);
    expect(list[0].status).toBe('pending');

    expect(leadDupeGet('dupe-1')!.candidate.company).toBe('重复陶瓷有限公司');
    expect(leadDupeGet('no-such')).toBeNull();
  });

  it('按状态过滤', () => {
    leadDupeInsert({ id: 'dupe-1', candidate, matchedLeadId: 'lead-master', match, status: 'pending' });
    leadDupeInsert({ id: 'dupe-2', candidate, matchedLeadId: 'lead-master', match, status: 'merged' });
    expect(leadDupeList({ status: 'pending' }).map((d) => d.id)).toEqual(['dupe-1']);
    expect(leadDupeList({ status: 'merged' }).map((d) => d.id)).toEqual(['dupe-2']);
  });

  it('状态流转 pending → merged 记 resolvedAt；未知 id 报错', () => {
    leadDupeInsert({ id: 'dupe-1', candidate, matchedLeadId: 'lead-master', match, status: 'pending' });
    leadDupeSetStatus('dupe-1', 'merged');
    const row = leadDupeGet('dupe-1')!;
    expect(row.status).toBe('merged');
    expect(row.resolvedAt).toBeTruthy();

    expect(() => leadDupeSetStatus('no-such', 'dismissed')).toThrow(/不存在/);
  });
});

describe('merge_log 合并日志', () => {
  it('append-only round-trip：fieldSources / relationMoves 结构化往返', () => {
    mergeLogInsert({
      id: 'm1',
      masterId: 'lead-master',
      slaveId: 'lead-slave',
      dupeId: 'dupe-1',
      fieldSources: { phone: 'lead-slave' },
      relationMoves: [{ table: 'tickets', fromLeadId: 'lead-slave', toLeadId: 'lead-master', rows: 2 }],
      op: 'merge',
      by: 'user',
    });
    mergeLogInsert({
      id: 'm2',
      masterId: 'lead-master',
      slaveId: 'lead-slave',
      dupeId: 'dupe-1',
      fieldSources: {},
      relationMoves: [],
      op: 'undo',
      by: 'user',
      note: '误并撤销',
    });

    const logs = mergeLogList({ masterId: 'lead-master' });
    expect(logs.map((l) => l.op)).toEqual(['undo', 'merge']); // at DESC，后写在前
    const merge = logs[1];
    expect(merge.fieldSources).toEqual({ phone: 'lead-slave' });
    expect(merge.relationMoves).toEqual([
      { table: 'tickets', fromLeadId: 'lead-slave', toLeadId: 'lead-master', rows: 2 },
    ]);
    expect(logs[0].note).toBe('误并撤销');
  });

  it('按 slaveId / op 过滤', () => {
    mergeLogInsert({
      id: 'm1', masterId: 'a', slaveId: 'b', fieldSources: {}, relationMoves: [], op: 'merge', by: 'user',
    });
    expect(mergeLogList({ slaveId: 'b', op: 'merge' })).toHaveLength(1);
    expect(mergeLogList({ slaveId: 'b', op: 'undo' })).toHaveLength(0);
    expect(mergeLogList({ slaveId: 'nope' })).toHaveLength(0);
  });
});

describe('leads 软合并指针与身份键', () => {
  it('存量行读取默认值（mergedInto null / identity 空键）', () => {
    leadUpsert({ id: 'lead-1', name: '测试有限公司', source: 'b2b' });
    const lead = leadGet('lead-1')!;
    expect(lead.mergedInto).toBeNull();
    expect(lead.identity).toEqual({
      creditCode: '', websiteHost: '', phones: [], emails: [], nameNorm: '', regionNorm: '',
    });
  });

  it('mergedInto / identity 写入后可读；列表默认过滤已合并行', () => {
    leadUpsert({ id: 'lead-master', name: '主记录', source: 'b2b' });
    leadUpsert({ id: 'lead-slave', name: '被并记录', source: 'b2b' });
    leadUpdate('lead-slave', {
      mergedInto: 'lead-master',
      identity: {
        creditCode: '91440300MA5EXXXX1A',
        websiteHost: 'example.com',
        phones: ['13800138000'],
        emails: ['a@b.com'],
        nameNorm: '测试',
        regionNorm: '佛山',
      },
    });

    expect(leadGet('lead-slave')!.mergedInto).toBe('lead-master');
    expect(leadGet('lead-slave')!.identity.websiteHost).toBe('example.com');

    const visible = leadList().map((l) => l.id);
    expect(visible).toContain('lead-master');
    expect(visible).not.toContain('lead-slave');

    const withMerged = leadList({ includeMerged: true }).map((l) => l.id);
    expect(withMerged).toContain('lead-slave');
  });
});
