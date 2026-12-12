/**
 * SQLite 数据层 —— 合同域（contracts 表 CRUD 与状态机推进）
 */

import { getDb, safeParse } from './connection';
import { logEvent } from '../log/logger';
import type { ContractStatus } from '../../shared/contract/contract';

/* ------------------------------ Contracts ------------------------------ */

/**
 * 合同状态枚举：唯一定义在 `client/shared/contract.ts`，
 * 此处 import 后原样 re-export，禁止在主进程再维护一份平行定义。
 */
export type { ContractStatus };

export interface ContractRow {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: ContractStatus;
  items: string[];
  cdsDeliveryId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractInsert {
  id?: string;
  leadId: string;
  customerName: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
  createdAt?: string;
}

export interface ContractPatch {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
}

/** 线性流转路径（Terminated 可从任意非终态进入，不在路径内） */
const CONTRACT_FLOW: readonly ContractStatus[] = ['Quoted', 'Signed', 'Paid', 'Completed'];
/** 终态：进入后不可再推进 */
const CONTRACT_TERMINAL_STATUS: readonly ContractStatus[] = ['Completed', 'Terminated'];

const CONTRACT_SELECT = `
  SELECT id, lead_id AS leadId, customer_name AS customerName, amount, status,
         items, cds_delivery_id AS cdsDeliveryId,
         created_at AS createdAt, updated_at AS updatedAt
  FROM contracts
`;

function parseContractRow(raw: Record<string, unknown>): ContractRow {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    customerName: raw.customerName as string,
    amount: Number(raw.amount ?? 0),
    status: raw.status as ContractRow['status'],
    items: safeParse((raw.items as string) ?? '[]', []),
    cdsDeliveryId: (raw.cdsDeliveryId ?? null) as string | null,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export function contractList(query: { status?: ContractRow['status']; leadId?: string } = {}): ContractRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${CONTRACT_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseContractRow);
}

export function contractGet(id: string): ContractRow | null {
  const d = getDb();
  const row = d.prepare(`${CONTRACT_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseContractRow(row as Record<string, unknown>);
}

export function contractInsert(item: ContractInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  // 与 comment-leads / lead-gate 一致：Date.now 加随机后缀，避免同毫秒批量建档撞 UNIQUE
  const id = item.id ?? `CON-${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 8)}`;
  d.prepare(`
    INSERT INTO contracts
      (id, lead_id, customer_name, amount, status, items, cds_delivery_id, created_at, updated_at)
    VALUES
      (@id, @leadId, @customerName, @amount, @status, @items, @cdsDeliveryId, @createdAt, @updatedAt)
  `).run({
    id,
    leadId: item.leadId,
    customerName: item.customerName,
    amount: item.amount ?? 0,
    status: item.status ?? 'Quoted',
    items: JSON.stringify(item.items ?? []),
    cdsDeliveryId: item.cdsDeliveryId ?? null,
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  // v2 全局日志：建合同留痕（业务链起点，biz=合同id+线索id；traceId 自动继承调用链）
  logEvent('INFO', 'DB-CONTRACT', 'contractInsert', {
    id, leadId: item.leadId, customerName: item.customerName, amount: item.amount ?? 0,
  }, undefined, undefined, [id, item.leadId].filter(Boolean).join(','));
  return id;
}

/**
 * 合同字段更新（公开 IPC 通道）。状态是状态机管辖字段，禁止经 update 直改，
 * 必须走 contractAdvance（contract:advance 守卫），防止绕过流转规则。
 */
export function contractUpdate(id: string, patch: ContractPatch): void {
  if ('status' in patch) {
    throw new Error('合同状态必须通过状态推进（contract:advance）修改，不允许直接更新');
  }
  contractUpdateRaw(id, patch);
}

function contractUpdateRaw(id: string, patch: ContractPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };
  const map: Record<string, { col: string; json?: boolean }> = {
    leadId: { col: 'lead_id' },
    customerName: { col: 'customer_name' },
    amount: { col: 'amount' },
    status: { col: 'status' },
    items: { col: 'items', json: true },
    cdsDeliveryId: { col: 'cds_delivery_id' },
  };
  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }
  if (fields.length === 0) return;
  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();
  d.prepare(`UPDATE contracts SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

/**
 * 合同状态推进（主进程状态机守卫）：
 * - 省略 toStatus 时按线性下一状态推进（Quoted→Signed→Paid→Completed）
 * - toStatus === 'Terminated' 允许从任意非终态进入
 * - 终态（Completed / Terminated）不可再推进；不允许回退与原地流转
 *
 * @returns 推进后的合同行
 */
export function contractAdvance(
  id: string,
  toStatus?: ContractRow['status'],
  // 与工单推进签名对齐（本机单用户恒为「我」；contracts 表无操作人列，仅作预留）
  _operator = '我'
): ContractRow {
  const current = contractGet(id);
  if (!current) throw new Error(`合同 ${id} 不存在`);
  if (CONTRACT_TERMINAL_STATUS.includes(current.status)) {
    throw new Error(
      `合同已${current.status === 'Completed' ? '完成' : '终止'}（终态），不能再推进状态`
    );
  }

  let target: ContractStatus;
  if (toStatus === undefined) {
    const next = CONTRACT_FLOW[CONTRACT_FLOW.indexOf(current.status) + 1];
    if (!next) {
      throw new Error(`合同 ${id} 当前状态 ${current.status} 无可推进的下一状态`);
    }
    target = next;
  } else if (toStatus === 'Terminated') {
    target = toStatus;
  } else {
    const fromIdx = CONTRACT_FLOW.indexOf(current.status);
    const toIdx = CONTRACT_FLOW.indexOf(toStatus);
    if (toIdx < 0 || toIdx <= fromIdx) {
      throw new Error(`非法状态流转：合同 ${id} 不能从 ${current.status} 推进到 ${toStatus}`);
    }
    target = toStatus;
  }

  const d = getDb();
  const now = new Date().toISOString();
  // 事务包裹：状态推进为原子动作，避免并发写产生中间态
  const apply = d.transaction(() => {
    d.prepare('UPDATE contracts SET status = ?, updated_at = ? WHERE id = ?').run(target, now, id);
  });
  apply();

  // v2 全局日志：合同状态推进留痕（traceId 自动继承调用链；biz=合同id 为业务链主线）
  logEvent('INFO', 'DB-CONTRACT', 'contractAdvance', {
    id, leadId: current.leadId ?? '', from: current.status, to: target,
  }, undefined, undefined, [id, current.leadId ?? ''].filter(Boolean).join(','));

  return contractGet(id)!;
}

export function contractRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM contracts WHERE id = ?').run(id);
}

export function contractClear(): void {
  const d = getDb();
  d.exec('DELETE FROM contracts');
}

export function contractCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM contracts').get() as { c: number }).c;
}
