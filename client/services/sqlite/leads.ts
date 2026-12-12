/**
 * SQLite 数据层 —— 线索域（leads 表 CRUD 与 LTC 成交转化）
 */

import { randomUUID } from 'node:crypto';
import { getDb, safeParse } from './connection';
import { contractList, contractInsert } from './contracts';
import { recordAudit } from './audit';
import { logEvent } from '../log/logger';
import { parseFollowUpStrategy, stringifyFollowUpStrategy } from '../../shared/lead/followup-strategy';
import type { LeadIdentity, LeadQuality, LeadQualityLabel, LeadQualityReviewEntry, LeadQualityReviewInput, FollowUpStrategy } from '../../shared/contract/lead';

/* ------------------------------ Leads ------------------------------ */

/** FR-E8 质量列默认值：待验证 + 无评估/复核历史 */
const QUALITY_DEFAULT: LeadQuality = { label: 'pending', history: [], reviewHistory: [] };

/** FR-E9 身份键默认值：存量行无 identity 时补全空键（匹配引擎按需从行字段现算） */
const IDENTITY_DEFAULT: LeadIdentity = {
  creditCode: '',
  websiteHost: '',
  phones: [],
  emails: [],
  nameNorm: '',
  regionNorm: '',
};

function parseQuality(raw: unknown): LeadQuality {
  const parsed = safeParse(typeof raw === 'string' ? raw : '{}', {}) as Partial<LeadQuality>;
  return { ...QUALITY_DEFAULT, ...parsed };
}

function parseIdentity(raw: unknown): LeadIdentity {
  const parsed = safeParse(typeof raw === 'string' ? raw : '{}', {}) as Partial<LeadIdentity>;
  return { ...IDENTITY_DEFAULT, ...parsed };
}

export interface LeadRow {
  id: string;
  name: string;
  phone: string;
  source: string;
  grade: 'A' | 'B' | 'C';
  demand: string;
  budget: number;
  status: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp: string;
  followUpCount: number;
  followUpHistory: Array<{
    date: string;
    content: string;
    user: string;
    nextFollowUp?: string;
  }>;
  /** FR-E8 质量体系；存量行为空时由读取层补默认值（pending/无历史） */
  quality: LeadQuality;
  /** FR-E9 软合并指针（ADR-0007）：指向主记录 id 即被并记录；列表默认过滤 */
  mergedInto: string | null;
  /** FR-E9 身份键（标准化匹配索引；存量空行由读取层补默认） */
  identity: LeadIdentity;
  isCustomerCreated: boolean;
  fromCaptureId?: string | null;
  initialScore: number;
  suggestedReply: string;
  /** v17.6 跟进策略（无策略为 null） */
  followUpStrategy: FollowUpStrategy | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeadInsert {
  id: string;
  name: string;
  phone?: string;
  source: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  fromCaptureId?: string | null;
  initialScore?: number;
  suggestedReply?: string;
  /** v17.6 跟进策略 */
  followUpStrategy?: FollowUpStrategy | null;
  /** 迁移存量时保留原始创建时间；不填则当前时间 */
  createdAt?: string;
}

export interface LeadPatch {
  name?: string;
  phone?: string;
  source?: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  followUpCount?: number;
  followUpHistory?: LeadRow['followUpHistory'];
  isCustomerCreated?: boolean;
  initialScore?: number;
  suggestedReply?: string;
  /** v17.6 跟进策略整体写入（null 表示清空） */
  followUpStrategy?: FollowUpStrategy | null;
  quality?: LeadQuality;
  /** FR-E9：mergedInto / identity 由去重合并域接口写入（leadDedupGate/mergeLead），一般不经此直改 */
  mergedInto?: string | null;
  identity?: LeadIdentity;
}

export function leadList(query: {
  status?: LeadRow['status'];
  source?: string;
  keyword?: string;
  /** 线索分级过滤（A/B/C；缺省不过滤） */
  grade?: string;
  /** 返回条数上限（缺省不限制，由调用方裁剪） */
  limit?: number;
  /** FR-E9：是否包含已合并（merged_into 非空）的记录，默认过滤 */
  includeMerged?: boolean;
} = {}): LeadRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (!query.includeMerged) {
    clauses.push('(merged_into IS NULL OR merged_into = \'\')');
  }
  if (query.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (query.source) {
    clauses.push('source = @source');
    params.source = query.source;
  }
  if (query.grade) {
    clauses.push('grade = @grade');
    params.grade = query.grade;
  }
  if (query.keyword) {
    clauses.push('(name LIKE @kw OR phone LIKE @kw OR demand LIKE @kw)');
    params.kw = `%${query.keyword}%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limitSql = query.limit ? ` LIMIT ${Math.max(1, Math.floor(query.limit))}` : '';
  const rows = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            quality AS quality,
            merged_into AS mergedInto,
            identity AS identity,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            follow_up_strategy AS followUpStrategy,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads ${where}
     ORDER BY created_at DESC${limitSql}`
  ).all(params) as Array<Record<string, unknown>>;

  const mapped = rows.map((r) => ({
    ...r,
    followUpHistory: safeParse((r.followUpHistory as string) ?? '[]', []),
    quality: parseQuality(r.quality),
    mergedInto: (r.mergedInto as string) || null,
    identity: parseIdentity(r.identity),
    isCustomerCreated: Boolean(r.isCustomerCreated),
    followUpStrategy: parseFollowUpStrategy(r.followUpStrategy),
  }));
  return mapped as unknown as LeadRow[];
}

export function leadGet(id: string): LeadRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            quality AS quality,
            merged_into AS mergedInto,
            identity AS identity,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            follow_up_strategy AS followUpStrategy,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads WHERE id = ?`
  ).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    ...row,
    followUpHistory: safeParse((row.followUpHistory as string) ?? '[]', []),
    quality: parseQuality(row.quality),
    mergedInto: (row.mergedInto as string) || null,
    identity: parseIdentity(row.identity),
    isCustomerCreated: Boolean(row.isCustomerCreated),
    followUpStrategy: parseFollowUpStrategy(row.followUpStrategy),
  } as unknown as LeadRow;
}

export function leadBatchInsert(items: LeadInsert[]): string[] {
  const d = getDb();
  const now = new Date().toISOString();
  const stmt = d.prepare(`
    INSERT INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply, follow_up_strategy,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply, @followUpStrategy,
       @createdAt, @updatedAt)
    ON CONFLICT(id) DO NOTHING
  `);
  // A-6-1：显式冲突目标替换 INSERT OR IGNORE（同 A-3-4 纪律）——主键去重语义保留，
  // 其余约束违规恢复为真报错，不再整行静默吞
  const tx = d.transaction((rows: LeadInsert[]) => {
    for (const r of rows) {
      stmt.run({
        id: r.id,
        name: r.name,
        phone: r.phone ?? '',
        source: r.source,
        grade: r.grade ?? 'B',
        demand: r.demand ?? '',
        budget: r.budget ?? 0,
        status: r.status ?? 'Valid',
        nextFollowUp: r.nextFollowUp ?? '',
        fromCaptureId: r.fromCaptureId ?? null,
        initialScore: r.initialScore ?? 0,
        suggestedReply: r.suggestedReply ?? '',
        followUpStrategy: stringifyFollowUpStrategy(r.followUpStrategy),
        createdAt: r.createdAt ?? now,
        updatedAt: now,
      });
    }
  });
  tx(items);
  return items.map((i) => i.id);
}

export function leadUpsert(item: LeadInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply, follow_up_strategy,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply, @followUpStrategy,
       @createdAt, @updatedAt)
    ON CONFLICT(id) DO UPDATE SET
      name        = excluded.name,
      phone       = excluded.phone,
      demand      = excluded.demand,
      updated_at  = excluded.updated_at
  `).run({
    id: item.id,
    name: item.name,
    phone: item.phone ?? '',
    source: item.source,
    grade: item.grade ?? 'B',
    demand: item.demand ?? '',
    budget: item.budget ?? 0,
    status: item.status ?? 'Valid',
    nextFollowUp: item.nextFollowUp ?? '',
    fromCaptureId: item.fromCaptureId ?? null,
    initialScore: item.initialScore ?? 0,
    suggestedReply: item.suggestedReply ?? '',
    followUpStrategy: stringifyFollowUpStrategy(item.followUpStrategy),
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  // v2 全局日志：线索建档/更新留痕（业务链主线 biz=线索id）
  logEvent('INFO', 'DB-LEAD', 'leadUpsert', {
    id: item.id, name: item.name, source: item.source, grade: item.grade ?? 'B', status: item.status ?? 'Valid',
  }, undefined, undefined, item.id);
  return item.id;
}

export function leadUpdate(id: string, patch: LeadPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const map: Record<string, { col: string; json?: boolean }> = {
    name: { col: 'name' },
    phone: { col: 'phone' },
    grade: { col: 'grade' },
    demand: { col: 'demand' },
    budget: { col: 'budget' },
    status: { col: 'status' },
    nextFollowUp: { col: 'next_follow_up' },
    followUpCount: { col: 'follow_up_count' },
    followUpHistory: { col: 'follow_up_history', json: true },
    quality: { col: 'quality', json: true },
    mergedInto: { col: 'merged_into' },
    identity: { col: 'identity', json: true },
    isCustomerCreated: { col: 'is_customer_created' },
    initialScore: { col: 'initial_score' },
    suggestedReply: { col: 'suggested_reply' },
  };

  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }
  // v17.6 策略：自定义序列化（对象→JSON / null→空串），不走通用 json 分支（null→'null' 会被当成非法 JSON）
  if ('followUpStrategy' in patch) {
    fields.push('follow_up_strategy = @followUpStrategy');
    params.followUpStrategy = stringifyFollowUpStrategy(patch.followUpStrategy);
  }

  if (fields.length === 0) return;

  // 审计（T-007，ADR-0018）：先取变更前快照，写后取变更后，仅记录变化字段
  const before = leadGet(id);
  if (!before) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE leads SET ${fields.join(', ')} WHERE id = @id`).run(params);

  const after = leadGet(id);
  if (!after) return;
  const diffKeys = (Object.keys(map) as Array<keyof typeof map>).filter(
    (k) => JSON.stringify((before as any)[k]) !== JSON.stringify((after as any)[k])
  );
  if (diffKeys.length === 0) return;
  const beforeSummary: Record<string, unknown> = {};
  const afterSummary: Record<string, unknown> = {};
  for (const k of diffKeys) {
    beforeSummary[k] = (before as any)[k];
    afterSummary[k] = (after as any)[k];
  }
  recordAudit({
    action: 'update',
    entityType: 'lead',
    entityId: id,
    beforeSummary,
    afterSummary,
  });
  // v2 全局日志：线索字段更新留痕（业务链主线 biz=线索id，带变更字段名）
  logEvent('INFO', 'DB-LEAD', 'leadUpdate', {
    id, changed: diffKeys,
  }, undefined, undefined, id);
}

/** 复核动作 → 质量标签映射（ADR-0005：质量标签与业务状态机正交） */
const REVIEW_LABEL: Record<LeadQualityReviewEntry['action'], LeadQualityLabel> = {
  verify: 'verified',
  invalidate: 'excluded',
  exclude: 'excluded',
  markDuplicate: 'duplicate',
  markPending: 'pending',
  markInvalidContact: 'invalid-contact',
};

/**
 * 人工复核（FR-E8.2）：追加 reviewHistory 并更新质量标签。
 * 不覆盖原则：原始证据、评估历史（latest/history）一律只读保留，复核仅新增记录。
 */
export function leadReviewQuality(id: string, review: LeadQualityReviewInput): LeadRow {
  const lead = leadGet(id);
  if (!lead) throw new Error(`线索 ${id} 不存在`);
  const entry: LeadQualityReviewEntry = {
    action: review.action,
    by: review.by?.trim() || 'user',
    at: new Date().toISOString(),
    note: review.note?.trim() || undefined,
  };
  const next: LeadQuality = {
    ...lead.quality,
    label: REVIEW_LABEL[review.action],
    reviewHistory: [...lead.quality.reviewHistory, entry],
  };
  leadUpdate(id, { quality: next });
  const updated = leadGet(id);
  if (!updated) throw new Error(`线索 ${id} 复核后读取失败`);
  return updated;
}

export function leadRemove(id: string): void {
  const d = getDb();
  const before = leadGet(id);
  // 事务级联：线索删除时同步清理其工单与合同，并解除评论线索的关联指针，
  // 避免「线索已删、工单/合同仍指向它」的孤儿数据。（followups/evidence 属评论线索命名空间，不动）
  const cascade = d.transaction((leadId: string) => {
    d.prepare('DELETE FROM tickets WHERE lead_id = ?').run(leadId);
    d.prepare('DELETE FROM contracts WHERE lead_id = ?').run(leadId);
    d.prepare('UPDATE comment_leads SET imported_lead_id = NULL WHERE imported_lead_id = ?').run(leadId);
    d.prepare('DELETE FROM leads WHERE id = ?').run(leadId);
  });
  cascade(id);
  if (before) {
    recordAudit({
      action: 'delete',
      entityType: 'lead',
      entityId: id,
      beforeSummary: { name: before.name, status: before.status, grade: before.grade, phone: before.phone },
      afterSummary: { deleted: true, cascaded: ['tickets', 'contracts'] },
    });
  }
}

export function leadClear(): void {
  const d = getDb();
  d.exec('DELETE FROM leads');
}

/** 按手机号查活动线索（未合并）；命中返回 {id,name,status}，否则 null（MCP 建档软去重用） */
export function findActiveLeadByPhone(phone: string): { id: string; name: string; status: string } | null {
  if (!phone) return null;
  const d = getDb();
  const row = d.prepare(
    `SELECT id, name, status FROM leads
     WHERE phone = ? AND (merged_into IS NULL OR merged_into = '') LIMIT 1`
  ).get(phone) as { id: string; name: string; status: string } | undefined;
  return row ?? null;
}

/** 线索跟进记录列表（lead_followups，新记录在前） */
export function leadFollowups(leadId: string): Array<{
  id: string; note: string; nextAt: string | null; done: number; createdAt: string;
}> {
  const d = getDb();
  return d.prepare(
    `SELECT id, note, next_at AS nextAt, done, created_at AS createdAt
     FROM lead_followups WHERE lead_id = ? ORDER BY created_at DESC`
  ).all(leadId) as Array<{ id: string; note: string; nextAt: string | null; done: number; createdAt: string }>;
}

/**
 * 追加一条跟进记录（同事务：lead_followups 插入 + follow_up_history 追加 +
 * follow_up_count+1 + next_follow_up 补写）。user 记录跟进人（默认 workbuddy——Agent 通道）。
 */
export function leadAddFollowup(input: {
  leadId: string;
  note: string;
  nextAt?: string;
  user?: string;
}): { added: boolean; leadId: string; followUpCount: number } {
  const d = getDb();
  const row = leadGet(input.leadId);
  if (!row) throw new Error(`线索 ${input.leadId} 不存在`);
  const now = new Date().toISOString();
  const history = [...row.followUpHistory, {
    date: now,
    content: input.note,
    user: input.user ?? 'workbuddy',
    ...(input.nextAt ? { nextFollowUp: input.nextAt } : {}),
  }];
  const tx = d.transaction(() => {
    d.prepare(
      `INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at) VALUES (?, ?, ?, ?, 0, ?)`
    ).run(`fu-${randomUUID()}`, input.leadId, input.note, input.nextAt ?? null, now);
    d.prepare(
      `UPDATE leads SET follow_up_count = follow_up_count + 1, follow_up_history = ?,
         next_follow_up = COALESCE(?, next_follow_up), updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(history), input.nextAt ?? null, now, input.leadId);
    return history.length;
  });
  const count = tx();
  return { added: true, leadId: input.leadId, followUpCount: count };
}

/** 调试/迁移用：返回 leads 表当前记录数 */
export function leadCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM leads').get() as { c: number }).c;
}

/**
 * 线索成交原子链路（同事务）：创建合同草稿（Quoted）+ 线索标记 Converted。
 * 取代渲染层「先插合同再改线索」的两步 IPC，杜绝中间态。
 */
export function leadConvertToContract(input: {
  leadId: string;
  amount?: number;
  items?: string[];
}): { contractId: string } {
  const d = getDb();
  const lead = leadGet(input.leadId);
  if (!lead) throw new Error(`线索 ${input.leadId} 不存在`);
  if (lead.status === 'Converted') throw new Error('该线索已成交，不能重复转化');
  if (contractList({ leadId: lead.id }).length > 0) {
    throw new Error('该线索已存在合同，请直接在 LTC 转化中查看');
  }

  let contractId = '';
  const convert = d.transaction(() => {
    contractId = contractInsert({
      leadId: lead.id,
      customerName: lead.name,
      amount: input.amount ?? lead.budget ?? 0,
      status: 'Quoted',
      items: input.items ?? [],
    });
    d.prepare(
      `UPDATE leads SET status = 'Converted', is_customer_created = 1, updated_at = @now WHERE id = @id`
    ).run({ now: new Date().toISOString(), id: lead.id });
  });
  convert();

  return { contractId };
}
