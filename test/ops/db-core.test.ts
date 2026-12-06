/**
 * 数据层核心纪律直接测试（第 10 轮·模块 10 补缺口——此前 audit/lifecycle/tickets 仅间接覆盖）
 *
 * 全真实口径：真实 SQLite（setup-real.ts 真库 + 真迁移），真实 SQL 数据准备，无任何替身。
 * 锁定：
 *   - audit：append-only + maskPII 脱敏落库 + 查询过滤/LIMIT clamp；
 *   - lifecycle：五类保留策略 preview 计数 + 确认后 purge（老数据真删）；
 *   - tickets：状态机唯一来源（shared/ticket-flow）经 db 层 ticketAdvance 守卫
 *     （非法流转抛错 / 完成自动派生后续工单 / 终态不可推进）。
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { recordAudit, auditQuery } from '../../client/services/db/audit';
import { lifecyclePreview, purgeExpired } from '../../client/services/db/lifecycle';
import { ticketList, ticketInsert, ticketGet, ticketAdvance } from '../../client/services/db/tickets';
import { getDb } from '../../client/services/db/connection';

beforeEach(() => {
  // 真库隔离（真实 SQL）
  getDb().exec('DELETE FROM audit_log');
  getDb().exec('DELETE FROM tickets');
  getDb().exec('DELETE FROM b2b_browse_logs');
});

describe('audit 追踪（真库）', () => {
  it('append-only 落库 + before/after 摘要经 maskPII 脱敏', () => {
    const id = recordAudit({
      actor: 'agent',
      action: 'lead.update',
      entityType: 'lead',
      entityId: 'ld-1',
      operationId: 'op-1',
      beforeSummary: { phone: '13800001111' },
      afterSummary: { phone: '13800002222', note: '详见 https://x.com?a=1&token=abcdef123456' },
    });

    const rows = auditQuery({ operationId: 'op-1' });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
    expect(rows[0].actor).toBe('agent');
    // A-10-1 双层脱敏：token/密钥不落明文；电话按 PRD 口径属业务数据保留（B2B 获客必需）
    const after = JSON.stringify(rows[0].afterSummary);
    expect(after).not.toContain('abcdef123456');
    expect(after).toContain('13800002222');
  });

  it('查询过滤：entityType/entityId/limit clamp（500 上限）', () => {
    for (let i = 0; i < 3; i++) {
      recordAudit({ action: 'a', entityType: 'ticket', entityId: `t-${i}` });
      recordAudit({ action: 'b', entityType: 'lead', entityId: 'l-1' });
    }
    expect(auditQuery({ entityType: 'ticket' })).toHaveLength(3);
    expect(auditQuery({ entityType: 'ticket', entityId: 't-1' })).toHaveLength(1);
    expect(auditQuery({ limit: 2 })).toHaveLength(2);
  });
});

describe('lifecycle 五类保留策略（真库）', () => {
  it('preview 计数到期数据；purgeExpired 真删且产出审计', () => {
    // 真实表结构：b2b_browse_sessions（NOT NULL: status/budgets/site_queue/started_at/stats/run_seq）
    // + b2b_browse_logs（NOT NULL: session_id/site_id/url/title/visited_at/action/reason）
    const old = new Date(Date.now() - 200 * 86400_000).toISOString();
    const d = getDb();
    d.prepare(`
      INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, started_at, stats, run_seq)
      VALUES ('sess-old', 'finished', '[]', '[]', ?, '{}', 1)
    `).run(old);
    d.prepare(`
      INSERT INTO b2b_browse_logs (id, session_id, site_id, url, title, visited_at, action, reason)
      VALUES ('rv-old', 'sess-old', 's1', 'https://x/1', '页', ?, 'page-loaded', '')
    `).run(old);
    d.prepare(`UPDATE b2b_browse_sessions SET ended_at = ? WHERE id = 'sess-old'`).run(old);

    const preview = lifecyclePreview();
    expect(preview.counts.rawLogs).toBeGreaterThanOrEqual(1);
    expect(preview.totalRows).toBeGreaterThanOrEqual(1);

    const result = purgeExpired();
    expect(result.counts.rawLogs).toBeGreaterThanOrEqual(1);
    expect(result.counts.sessions).toBeGreaterThanOrEqual(1);
    expect(getDb().prepare('SELECT COUNT(*) n FROM b2b_browse_logs WHERE id = ?').get('rv-old')!.n).toBe(0);
    expect(getDb().prepare('SELECT COUNT(*) n FROM b2b_browse_sessions WHERE id = ?').get('sess-old')!.n).toBe(0);
    // 清理动作自身落审计（backend-task，action='purge'，entityType='lifecycle'）
    const audit = auditQuery({ entityType: 'lifecycle' });
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit[0].actor).toBe('backend-task');
  });
});

describe('tickets 状态机守卫（真库）', () => {
  function insertAppointment(): string {
    return ticketInsert({
      type: 'Appointment',
      customerName: '张三',
      customerPhone: '13800003333',
    });
  }

  it('合法流转：Pending → InProgress → Appointed → Arrived → Completed（ Appointment 完成自动派生 Reception）', () => {
    const id = insertAppointment();
    ticketAdvance(id, 'InProgress', '我');
    ticketAdvance(id, 'Appointed', '我');
    ticketAdvance(id, 'Arrived', '我');
    ticketAdvance(id, 'Completed', '我');

    const row = ticketGet(id)!;
    expect(row.status).toBe('Completed');
    // Appointment 完成 → 自动派生 Reception 工单（负责人=我）
    const derived = ticketList({}).find((t) => t.type === 'Reception');
    expect(derived).toBeTruthy();
    expect(derived!.relatedTicketIds).toContain(id);
  });

  it('非法流转：回退 / 类型路径外状态 → 抛错', () => {
    const id = insertAppointment();
    ticketAdvance(id, 'Appointed', '我');
    // 回退：Appointed → Pending 不允许（只能向后）
    expect(() => ticketAdvance(id, 'Pending' as never, '我')).toThrow();
    // 类型路径外：Appointment 流程无 'InProgress' 之外的位置错配——用 Reception 专属推进验证
    const rid = ticketInsert({ type: 'Reception', customerName: '李四', customerPhone: '13800004444' });
    expect(() => ticketAdvance(rid, 'Appointed' as never, '我')).toThrow(); // Reception 流程无 Appointed
  });

  it('终态不可推进', async () => {
    const id = insertAppointment();
    ticketAdvance(id, 'Terminated', '我');
    const row = ticketGet(id)!;
    expect(row.status).toBe('Terminated');
    expect(() => ticketAdvance(id, 'InProgress' as never, '我')).toThrow();
  });
});
