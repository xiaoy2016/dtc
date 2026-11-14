/**
 * T-07-007（ADR-0018）：统一审计追踪单测。
 * 覆盖：写路径审计链完整可查（entity 查询）、前后摘要仅含变化字段、
 *       摘要脱敏（身份证/银行卡 → [已脱敏]，电话属 B2B 业务数据保留）、
 *       merge/undo-merge 以 operationId 贯穿执行链、lifecycle 清理动作审计、
 *       查询过滤（action / operationId / limit 截断）。
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import './helpers/mock-electron';
import { getDb } from '../../client/services/sqlite';
import {
  recordAudit,
  auditQuery,
  type AuditRow,
} from '../../client/services/db/audit';
import { leadUpsert, leadUpdate, leadRemove, leadGet } from '../../client/services/db/leads';
import { mergeLeadPair, undoMerge } from '../../client/services/db/lead-gate';
import { ticketInsert, ticketUpdate, ticketRemove, ticketGet, type TicketInsert } from '../../client/services/db/tickets';
import { purgeExpired } from '../../client/services/db/lifecycle';

beforeEach(() => {
  const d = getDb();
  d.exec(`
    DELETE FROM audit_log;
    DELETE FROM leads;
    DELETE FROM tickets;
    DELETE FROM merge_log;
    DELETE FROM lead_dupes;
    DELETE FROM b2b_browse_logs;
    DELETE FROM b2b_page_digests;
    DELETE FROM b2b_browse_sessions;
    DELETE FROM b2b_cruise_checkpoints;
    DELETE FROM comment_evidence;
    DELETE FROM b2b_meta;
  `);
});

afterAll(() => {
  try { (getDb() as any).close(); } catch { /* 忽略 */ }
});

function seedLeadPair(): { masterId: string; slaveId: string } {
  const masterId = 'L-master';
  const slaveId = 'L-slave';
  leadUpsert({ id: masterId, name: '主记录公司', phone: '13800000001', source: 'manual' });
  leadUpsert({ id: slaveId, name: '被并公司', phone: '13800000002', source: 'manual' });
  return { masterId, slaveId };
}

describe('写路径审计链', () => {
  it('leadUpdate 记 update 审计，前后摘要仅含变化字段', () => {
    leadUpsert({ id: 'L-1', name: '公司A', phone: '13800000001', source: 'manual' });
    leadUpdate('L-1', { demand: '全屋定制', budget: 200000 });

    const rows = auditQuery({ entityType: 'lead', entityId: 'L-1' });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const upd = rows.find((r) => r.action === 'update');
    expect(upd).toBeTruthy();
    expect(Object.keys(upd!.afterSummary)).toEqual(['demand', 'budget']);
    expect(upd!.afterSummary.demand).toBe('全屋定制');
    expect(upd!.beforeSummary).toEqual({ demand: '', budget: 0 });
    // 变化字段之外不进摘要（name/phone 未动）
    expect(upd!.afterSummary.name).toBeUndefined();
  });

  it('ticketInsert/ticketUpdate/ticketRemove 全链审计', () => {
    const t: TicketInsert = { id: 'S-TEST1', type: 'Measurement', customerName: '客户甲' };
    ticketInsert(t);
    ticketUpdate('S-TEST1', { assignedTo: '设计师乙' });
    ticketRemove('S-TEST1');

    const rows = auditQuery({ entityType: 'ticket', entityId: 'S-TEST1' });
    // 时间倒序 → delete / update / create
    expect(rows.map((r) => r.action)).toEqual(['delete', 'update', 'create']);
    expect(rows[2].afterSummary).toMatchObject({ type: 'Measurement', status: 'Pending' });
    expect(rows[1].afterSummary.assignedTo).toBe('设计师乙');
    expect(rows[0].beforeSummary.type).toBe('Measurement');
    expect(ticketGet('S-TEST1')).toBeNull();
  });

  it('auditQuery 按 operationId 贯穿 merge 执行链', () => {
    const { masterId, slaveId } = seedLeadPair();
    const entry = mergeLeadPair(masterId, slaveId, { dupeId: undefined });
    const undoEntry = undoMerge(entry.id);

    // merge / undo-merge 是两个操作，各有独立 operationId（merge_log 行 id）
    const mergeRows = auditQuery({ operationId: entry.id });
    expect(mergeRows.map((r) => r.action)).toEqual(['merge']);
    expect(mergeRows[0].entityId).toBe(masterId);
    expect(mergeRows[0].afterSummary.slaveId).toBe(slaveId);

    const undoRows = auditQuery({ operationId: undoEntry.id });
    expect(undoRows.map((r) => r.action)).toEqual(['undo-merge']);
    expect(undoRows[0].afterSummary.restored).toBe(slaveId);

    // 按实体查询可见完整生命周期：merge 与 undo-merge 同链可见
    const byEntity = auditQuery({ entityType: 'lead', entityId: masterId });
    expect(byEntity.map((r) => r.action).sort()).toEqual(['merge', 'undo-merge']);

    // merge 落档后：被并记录保留行 + 撤销恢复
    expect(leadGet(slaveId)!.mergedInto).toBeNull();
  });

  it('leadRemove 记 delete 审计（级联提示）', () => {
    leadUpsert({ id: 'L-del', name: '待删公司', source: 'manual' });
    leadRemove('L-del');
    const rows = auditQuery({ entityType: 'lead', entityId: 'L-del', action: 'delete' });
    expect(rows.length).toBe(1);
    expect(rows[0].afterSummary.deleted).toBe(true);
  });
});

describe('审计摘要脱敏（§8.6）', () => {
  it('身份证号/银行卡号脱敏，电话作为 B2B 业务数据保留', () => {
    leadUpsert({ id: 'L-pii', name: '客户丙', phone: '13911112222', source: 'manual' });
    const idCard = '11010119900307851X';
    const bankCard = '6222020200112233445';
    leadUpdate('L-pii', { demand: `业主 ${idCard} 卡号 ${bankCard}，电话 13911112222` });

    const upd = auditQuery({ entityType: 'lead', entityId: 'L-pii', action: 'update' })[0];
    const text = JSON.stringify(upd.afterSummary);
    expect(text).not.toContain(idCard);
    expect(text).not.toContain(bankCard);
    expect(text).toContain('[已脱敏]');
    // 电话属业务数据，按 PRD §3 口径不遮蔽
    expect(text).toContain('13911112222');
  });

  it('recordAudit 显式摘要中的身份证同样脱敏', () => {
    recordAudit({
      action: 'export',
      entityType: 'lead',
      entityId: 'L-x',
      afterSummary: { note: '导出含身份证 110101199003078515' },
    });
    const row = auditQuery({ entityType: 'lead', entityId: 'L-x' })[0];
    expect((row.afterSummary.note as string)).toContain('[已脱敏]');
    expect((row.afterSummary.note as string)).not.toContain('110101199003078515');
  });
});

describe('后台动作审计', () => {
  it('lifecycle 清理记 purge 审计（backend-task/background）', () => {
    const r = purgeExpired();
    const rows = auditQuery({ action: 'purge', entityType: 'lifecycle' });
    expect(rows.length).toBe(1);
    expect(rows[0].actor).toBe('backend-task');
    expect(rows[0].entry).toBe('background');
    expect(rows[0].result).toBe('ok');
    expect((rows[0].afterSummary.purgedAt as string)).toBeTruthy();
    // 计数与清理结果一致
    const counts = rows[0].afterSummary.counts as Record<string, number>;
    expect(counts.rawLogs).toBe(r.counts.rawLogs);
  });
});

describe('查询过滤', () => {
  it('按 action / 时间段过滤，limit 截断（上限 500）', () => {
    for (let i = 0; i < 3; i++) {
      recordAudit({ action: 'export', entityType: 'digest', entityId: `d-${i}` });
    }
    recordAudit({ action: 'update', entityType: 'digest', entityId: 'd-0' });

    expect(auditQuery({ action: 'export', entityType: 'digest' }).length).toBe(3);
    expect(auditQuery({ entityType: 'digest', limit: 2 }).length).toBe(2);
    // 上限钳制：limit 100000 → 最多 500
    const huge = auditQuery({ entityType: 'digest', limit: 100000 });
    expect(huge.length).toBeLessThanOrEqual(500);

    // 时间过滤：from 在未来 → 空；to 覆盖全部
    const future = new Date(Date.now() + 3600e3).toISOString();
    expect(auditQuery({ entityType: 'digest', from: future }).length).toBe(0);
    const all = auditQuery({ entityType: 'digest', to: future });
    expect(all.length).toBe(4);
    // 时间倒序
    const tsList = all.map((r: AuditRow) => r.ts);
    expect([...tsList].sort().reverse()).toEqual(tsList);
  });
});
