/**
 * SQLite 数据层 —— 工单域（tickets 表 CRUD 与状态机推进）
 */

import { getDb, safeParse } from './connection';
import { recordAudit } from './audit';
import { logEvent } from '../log/logger';
import { TICKET_NEXT_TYPE, canAdvanceTicket } from '../../shared/ticket/ticket-flow';
import type { TicketType, TicketStatus, TicketStatusHistoryEntry } from '../../shared/contract/ticket';

/* ------------------------------ Tickets ------------------------------ */

/**
 * 工单枚举与状态历史条目：唯一定义在 `client/shared/contract.ts`，
 * 此处 import 后原样 re-export，禁止在主进程再维护一份平行定义。
 */
export type { TicketType, TicketStatus, TicketStatusHistoryEntry };

/** 工单在主进程的完整行记录（已 JSON 反序列化） */
export interface TicketRow {
  id: string;
  type: TicketType;
  status: TicketStatus;
  leadId: string | null;
  customerName: string;
  customerPhone: string;
  assignedTo: string;
  appointmentTime: string;
  appointmentLocation: string;
  dueDate: string;
  leadGrade: string | null;
  statusHistory: TicketStatusHistoryEntry[];
  attachments: unknown[];
  relatedTicketIds: string[];
  receptionSchemeConfirmed: boolean;
  receptionSchemeNotes: string;
  receptionDeepDemands: Record<string, unknown>;
  designRequirements: string;
  designCycle: string;
  designFiles: Record<string, unknown>;
  measurementAddress: string;
  measurementPerson: string;
  measurementData: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles: unknown[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt: string;
  updatedAt: string;
}

export interface TicketInsert {
  id?: string;
  type: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt?: string;
}

export interface TicketPatch {
  type?: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName?: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
}

function parseTicketRow(raw: Record<string, unknown>): TicketRow {
  const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
  return {
    id: raw.id as string,
    type: raw.type as TicketType,
    status: raw.status as TicketStatus,
    leadId: (raw.lead_id ?? null) as string | null,
    customerName: (raw.customer_name as string) ?? '',
    customerPhone: (raw.customer_phone as string) ?? '',
    assignedTo: (raw.assigned_to as string) ?? '',
    appointmentTime: (raw.appointment_time as string) ?? '',
    appointmentLocation: (raw.appointment_location as string) ?? '',
    dueDate: (raw.due_date as string) ?? '',
    leadGrade: (raw.lead_grade ?? null) as string | null,
    statusHistory: safeParse((raw.status_history as string) ?? '[]', []),
    attachments: safeParse((raw.attachments as string) ?? '[]', []),
    relatedTicketIds: safeParse((raw.related_ticket_ids as string) ?? '[]', []),
    receptionSchemeConfirmed: Boolean(raw.reception_scheme_confirmed),
    receptionSchemeNotes: (raw.reception_scheme_notes as string) ?? '',
    receptionDeepDemands: safeParse((raw.reception_deep_demands as string) ?? '{}', {}),
    designRequirements: (raw.design_requirements as string) ?? '',
    designCycle: (raw.design_cycle as string) ?? '',
    designFiles: safeParse((raw.design_files as string) ?? '{}', {}),
    measurementAddress: (raw.measurement_address as string) ?? '',
    measurementPerson: (raw.measurement_person as string) ?? '',
    measurementData: safeParse((raw.measurement_data as string) ?? '{}', {}),
    appointmentType: raw.appointment_type as string | undefined,
    contactPerson: raw.contact_person as string | undefined,
    communicationNotes: raw.communication_notes as string | undefined,
    demandPreference: raw.demand_preference as string | undefined,
    budget: num(raw.budget),
    gradeReason: raw.grade_reason as string | undefined,
    serviceContent: raw.service_content as string | undefined,
    experienceFeedback: raw.experience_feedback as string | undefined,
    preliminaryDemand: raw.preliminary_demand as string | undefined,
    schemeFiles: safeParse((raw.scheme_files as string) ?? '[]', []),
    signedConfirmationUrl: raw.signed_confirmation_url as string | undefined,
    requirementList: raw.requirement_list as string | undefined,
    requirementListUrl: raw.requirement_list_url as string | undefined,
    executionTime: raw.execution_time as string | undefined,
    executionStandard: raw.execution_standard as string | undefined,
    actualExecutionTime: raw.actual_execution_time as string | undefined,
    exposureCount: num(raw.exposure_count),
    engagementCount: num(raw.engagement_count),
    leadCount: num(raw.lead_count),
    opsScheduleId: (raw.ops_schedule_id as string) ?? undefined,
    opsStage: (raw.ops_stage as TicketRow['opsStage']) ?? undefined,
    createdAt: raw.created_at as string,
    updatedAt: raw.updated_at as string,
  };
}

const TICKET_SELECT = `
  SELECT id, type, status, lead_id, customer_name, customer_phone, assigned_to,
         appointment_time, appointment_location, due_date, lead_grade,
         status_history, attachments, related_ticket_ids,
         reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
         design_requirements, design_cycle, design_files,
         measurement_address, measurement_person, measurement_data,
         appointment_type, contact_person, communication_notes, demand_preference,
         budget, grade_reason, service_content, experience_feedback, preliminary_demand,
         scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
         execution_time, execution_standard, actual_execution_time,
         exposure_count, engagement_count, lead_count,
         ops_schedule_id, ops_stage,
         created_at, updated_at
  FROM tickets
`;

/** TicketPatch 字段 → tickets 列名映射（ticketUpdate diff 与 ticketUpdateRaw 写入共用） */
const colMap: Record<string, string> = {
  type: 'type', status: 'status', leadId: 'lead_id',
  customerName: 'customer_name', customerPhone: 'customer_phone',
  assignedTo: 'assigned_to', appointmentTime: 'appointment_time',
  appointmentLocation: 'appointment_location', dueDate: 'due_date',
  leadGrade: 'lead_grade',
  statusHistory: 'status_history', attachments: 'attachments',
  relatedTicketIds: 'related_ticket_ids',
  receptionSchemeConfirmed: 'reception_scheme_confirmed',
  receptionSchemeNotes: 'reception_scheme_notes',
  receptionDeepDemands: 'reception_deep_demands',
  designRequirements: 'design_requirements', designCycle: 'design_cycle',
  designFiles: 'design_files',
  measurementAddress: 'measurement_address', measurementPerson: 'measurement_person',
  measurementData: 'measurement_data',
  appointmentType: 'appointment_type', contactPerson: 'contact_person',
  communicationNotes: 'communication_notes', demandPreference: 'demand_preference',
  budget: 'budget', gradeReason: 'grade_reason',
  serviceContent: 'service_content', experienceFeedback: 'experience_feedback',
  preliminaryDemand: 'preliminary_demand',
  schemeFiles: 'scheme_files',
  signedConfirmationUrl: 'signed_confirmation_url',
  requirementList: 'requirement_list', requirementListUrl: 'requirement_list_url',
  executionTime: 'execution_time', executionStandard: 'execution_standard',
  actualExecutionTime: 'actual_execution_time',
  exposureCount: 'exposure_count', engagementCount: 'engagement_count', leadCount: 'lead_count',
  opsScheduleId: 'ops_schedule_id', opsStage: 'ops_stage',
};

export function ticketList(query: {
  status?: TicketStatus;
  type?: TicketType;
  leadId?: string;
  dueDate?: string;
} = {}): TicketRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.type)   { clauses.push('type = @type');     params.type = query.type; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  if (query.dueDate) { clauses.push('due_date = @dueDate'); params.dueDate = query.dueDate; }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${TICKET_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseTicketRow);
}

export function ticketGet(id: string): TicketRow | null {
  const d = getDb();
  const row = d.prepare(`${TICKET_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseTicketRow(row as Record<string, unknown>);
}

export function ticketInsert(item: TicketInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  const id = item.id ?? `S${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const statusHistory = item.statusHistory ?? [
    { status: (item.status ?? 'Pending') as TicketStatus, updatedAt: now, updatedBy: '系统' },
  ];

  d.prepare(`
    INSERT INTO tickets
      (id, type, status, lead_id, customer_name, customer_phone, assigned_to,
       appointment_time, appointment_location, due_date, lead_grade,
       status_history, attachments, related_ticket_ids,
       reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
       design_requirements, design_cycle, design_files,
       measurement_address, measurement_person, measurement_data,
       appointment_type, contact_person, communication_notes, demand_preference,
       budget, grade_reason, service_content, experience_feedback, preliminary_demand,
       scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
       execution_time, execution_standard, actual_execution_time,
       exposure_count, engagement_count, lead_count,
       ops_schedule_id, ops_stage,
       created_at, updated_at)
    VALUES
      (@id, @type, @status, @leadId, @customerName, @customerPhone, @assignedTo,
       @appointmentTime, @appointmentLocation, @dueDate, @leadGrade,
       @statusHistory, @attachments, @relatedTicketIds,
       @receptionSchemeConfirmed, @receptionSchemeNotes, @receptionDeepDemands,
       @designRequirements, @designCycle, @designFiles,
       @measurementAddress, @measurementPerson, @measurementData,
       @appointmentType, @contactPerson, @communicationNotes, @demandPreference,
       @budget, @gradeReason, @serviceContent, @experienceFeedback, @preliminaryDemand,
       @schemeFiles, @signedConfirmationUrl, @requirementList, @requirementListUrl,
       @executionTime, @executionStandard, @actualExecutionTime,
       @exposureCount, @engagementCount, @leadCount,
       @opsScheduleId, @opsStage,
       @createdAt, @updatedAt)
  `).run({
    id, type: item.type, status: item.status ?? 'Pending',
    leadId: item.leadId ?? null,
    customerName: item.customerName, customerPhone: item.customerPhone ?? '',
    assignedTo: item.assignedTo ?? '',
    appointmentTime: item.appointmentTime ?? '', appointmentLocation: item.appointmentLocation ?? '',
    dueDate: item.dueDate ?? '', leadGrade: item.leadGrade ?? null,
    statusHistory: JSON.stringify(statusHistory),
    attachments: JSON.stringify(item.attachments ?? []),
    relatedTicketIds: JSON.stringify(item.relatedTicketIds ?? []),
    receptionSchemeConfirmed: item.receptionSchemeConfirmed ? 1 : 0,
    receptionSchemeNotes: item.receptionSchemeNotes ?? '',
    receptionDeepDemands: JSON.stringify(item.receptionDeepDemands ?? {}),
    designRequirements: item.designRequirements ?? '',
    designCycle: item.designCycle ?? '',
    designFiles: JSON.stringify(item.designFiles ?? {}),
    measurementAddress: item.measurementAddress ?? '',
    measurementPerson: item.measurementPerson ?? '',
    measurementData: JSON.stringify(item.measurementData ?? {}),
    appointmentType: item.appointmentType, contactPerson: item.contactPerson,
    communicationNotes: item.communicationNotes, demandPreference: item.demandPreference,
    budget: item.budget, gradeReason: item.gradeReason,
    serviceContent: item.serviceContent, experienceFeedback: item.experienceFeedback,
    preliminaryDemand: item.preliminaryDemand,
    schemeFiles: JSON.stringify(item.schemeFiles ?? []),
    signedConfirmationUrl: item.signedConfirmationUrl,
    requirementList: item.requirementList, requirementListUrl: item.requirementListUrl,
    executionTime: item.executionTime, executionStandard: item.executionStandard,
    actualExecutionTime: item.actualExecutionTime,
    exposureCount: item.exposureCount, engagementCount: item.engagementCount, leadCount: item.leadCount,
    opsScheduleId: item.opsScheduleId ?? null, opsStage: item.opsStage ?? null,
    createdAt: item.createdAt ?? now, updatedAt: now,
  });
  recordAudit({
    action: 'create',
    entityType: 'ticket',
    entityId: id,
    afterSummary: { type: item.type, status: item.status ?? 'Pending', leadId: item.leadId ?? '' },
  });
  // v2 全局日志：建单留痕（业务链起点，biz=工单id+线索id；traceId 自动继承调用链）
  logEvent('INFO', 'DB-TICKET', 'ticketInsert', {
    id, type: item.type, status: item.status ?? 'Pending', leadId: item.leadId ?? '',
  }, undefined, undefined, [id, item.leadId ?? ''].filter(Boolean).join(','));
  return id;
}

/**
 * 工单字段更新（公开 IPC 通道）。状态是状态机管辖字段，禁止经 update 直改，
 * 必须走 ticketAdvance（canAdvanceTicket 守卫），防止绕过流转规则。
 */
export function ticketUpdate(id: string, patch: TicketPatch): void {
  if ('status' in patch) {
    throw new Error('工单状态必须通过状态推进（ticket:advance）修改，不允许直接更新');
  }
  const before = ticketGet(id);
  ticketUpdateRaw(id, patch);
  const after = ticketGet(id);
  if (!before || !after) return;
  const diffKeys = Object.keys(colMap).filter(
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
    entityType: 'ticket',
    entityId: id,
    beforeSummary,
    afterSummary,
  });
}

function ticketUpdateRaw(id: string, patch: TicketPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const jsonFields = new Set([
    'statusHistory', 'attachments', 'relatedTicketIds',
    'receptionDeepDemands', 'designFiles', 'measurementData', 'schemeFiles',
  ]);
  const boolFields = new Set(['receptionSchemeConfirmed']);

  for (const [key, col] of Object.entries(colMap)) {
    if (key in patch) {
      fields.push(`${col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      if (jsonFields.has(key)) params[key] = JSON.stringify(v ?? []);
      else if (boolFields.has(key)) params[key] = v ? 1 : 0;
      else params[key] = v;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE tickets SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function ticketRemove(id: string): void {
  const d = getDb();
  const before = ticketGet(id);
  d.prepare('DELETE FROM tickets WHERE id = ?').run(id);
  if (before) {
    recordAudit({
      action: 'delete',
      entityType: 'ticket',
      entityId: id,
      beforeSummary: { type: before.type, status: before.status, leadId: before.leadId ?? '' },
      afterSummary: { deleted: true },
    });
  }
}

export function ticketClear(): void {
  const d = getDb();
  d.exec('DELETE FROM tickets');
}

export function ticketCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM tickets').get() as { c: number }).c;
}

/**
 * 状态推进 + 自动生成后续工单
 *
 * @returns 推进后的工单行 + 如触发了后续工单生成则附上 nextTicket
 */
export interface TicketAdvanceResult {
  ticket: TicketRow;
  nextTicket: TicketRow | null;
}

export function ticketAdvance(
  id: string,
  newStatus: TicketStatus,
  operator = '我',
  notes?: string,
  /** 额外 patch（比如 receptionDeepDemands 等字段在状态推进时一起更新） */
  extraPatch?: TicketPatch
): TicketAdvanceResult {
  const d = getDb();
  const now = new Date().toISOString();
  const current = ticketGet(id);
  if (!current) throw new Error(`ticket ${id} not found`);

  // 状态机守卫：流转规则以 client/shared/ticket-flow.ts 为唯一来源
  if (!canAdvanceTicket(current.type, current.status, newStatus)) {
    throw new Error(
      `非法状态流转：${current.type} 工单 ${id} 不能从 ${current.status} 推进到 ${newStatus}`
    );
  }

  const newHistory: TicketStatusHistoryEntry[] = [
    ...current.statusHistory,
    { status: newStatus, updatedAt: now, updatedBy: operator, notes },
  ];

  const mergedPatch: TicketPatch = {
    ...extraPatch,
    status: newStatus,
    statusHistory: newHistory,
  };

  // 更新当前工单 + 派生后续工单：事务包裹，避免「已改状态但未派生」中间态
  // 自动 workflow：只在变成 Completed 时触发
  // 运营执行工单（本机自用待办）不向下派生工单，由完成状态直接驱动排期状态
  const applyAdvance = d.transaction((): TicketRow | null => {
    ticketUpdateRaw(id, mergedPatch);
    if (newStatus === 'Completed' && current.type !== 'OperationalExecution') {
      const next = TICKET_NEXT_TYPE[current.type];
      if (next) {
        const nextId = ticketInsert({
          type: next.type,
          status: 'Pending',
          leadId: current.leadId ?? undefined,
          customerName: current.customerName,
          customerPhone: current.customerPhone,
          assignedTo: next.assignee,
          leadGrade: current.leadGrade,
          appointmentTime: current.appointmentTime,
          appointmentLocation: current.appointmentLocation,
          relatedTicketIds: [current.id],
          statusHistory: [
            {
              status: 'Pending',
              updatedAt: now,
              updatedBy: '我',
              notes: `由 ${current.id}（${current.type}）完成后自动生成`,
            },
          ],
        });
        return ticketGet(nextId);
      }
    }
    return null;
  });
  const nextTicket: TicketRow | null = applyAdvance();

  // v2 全局日志：工单状态推进留痕（scope/step 固定，供场景断言；traceId 自动继承调用链）
  logEvent('INFO', 'DB-TICKET', 'ticketAdvance', {
    id, leadId: current.leadId ?? '', type: current.type, from: current.status, to: newStatus,
    nextTicketId: nextTicket ? nextTicket.id : null,
  }, undefined, undefined, [id, current.leadId ?? ''].filter(Boolean).join(',')); // biz=工单id+线索id（业务链主线）

  return {
    ticket: ticketGet(id)!,
    nextTicket,
  };
}
