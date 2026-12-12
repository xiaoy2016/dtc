/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 工单域（tickets 表 + 状态机推进）。
 */

/* ------------------------------ Tickets 工单 ------------------------------ */

export type TicketType =
  | 'Appointment'
  | 'Reception'
  | 'Measurement'
  | 'Design'
  | 'RequirementConfirmation'
  | 'OperationalExecution';

export type TicketStatus =
  | 'Pending'
  | 'InProgress'
  | 'ToBeAppointed'
  | 'Appointed'
  | 'Arrived'
  | 'Completed'
  | 'Terminated';

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源，改一处必查另一处） */
export const TICKET_STATUS = [
  'Pending', 'InProgress', 'ToBeAppointed', 'Appointed', 'Arrived', 'Completed', 'Terminated',
] as const;

export interface TicketStatusHistoryEntry {
  status: TicketStatus;
  updatedAt: string;
  updatedBy: string;
  notes?: string;
}

export interface TicketRecord {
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

  // workflow 核心
  statusHistory: TicketStatusHistoryEntry[];
  attachments: unknown[];
  relatedTicketIds: string[];

  // Reception 接待（老类型平铺）
  receptionSchemeConfirmed: boolean;
  receptionSchemeNotes: string;
  receptionDeepDemands: {
    style?: string;
    tileSpec?: string;
    quantity?: string;
    budget?: string;
    cycle?: string;
    specialReqs?: string;
    deliveryExpectation?: string;
    notes?: string;
    confirmed?: boolean;
    [k: string]: unknown;
  };

  // Design 设计（老类型平铺）
  designRequirements: string;
  designCycle: string;
  designFiles: {
    layoutUrl?: string;
    renderingsUrl?: string;
    detailsUrl?: string;
    renderings?: string[];
    [k: string]: unknown;
  };

  // Measurement 量尺（老类型平铺）
  measurementAddress: string;
  measurementPerson: string;
  measurementData: {
    dimensions?: string;
    floorPlanUrl?: string;
    photos?: string[];
    [k: string]: unknown;
  };

  // 其他业务字段（老类型平铺）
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

  /** 关联的内容排期 ID（运营执行工单由 AI 规划派发时回填） */
  opsScheduleId?: string;
  /** 运营工单阶段：Publish 发布执行 / DataCollect 数据回收 */
  opsStage?: 'Publish' | 'DataCollect';

  // 兜底 JSON（不再使用，保留兼容）
  extraData: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface TicketListQuery {
  status?: TicketStatus;
  type?: TicketType;
  leadId?: string;
  /** 按到期日精确过滤（YYYY-MM-DD），用于「今日工单」 */
  dueDate?: string;
}

export interface TicketInsertInput {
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
  receptionDeepDemands?: TicketRecord['receptionDeepDemands'];
  designRequirements?: string;
  designCycle?: string;
  designFiles?: TicketRecord['designFiles'];
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: TicketRecord['measurementData'];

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

export interface TicketPatchInput {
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
  receptionDeepDemands?: TicketRecord['receptionDeepDemands'];
  designRequirements?: string;
  designCycle?: string;
  designFiles?: TicketRecord['designFiles'];
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: TicketRecord['measurementData'];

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

export interface TicketAdvanceResult {
  ticket: TicketRecord;
  nextTicket: TicketRecord | null;
}

export interface TicketApi {
  list(query?: TicketListQuery): Promise<TicketRecord[]>;
  get(id: string): Promise<TicketRecord | null>;
  insert(item: TicketInsertInput): Promise<{ id: string }>;
  update(id: string, patch: TicketPatchInput): Promise<void>;
  remove(id: string): Promise<void>;
  /** 状态推进：追加 statusHistory，完成时自动生成后续工单 */
  advance(
    id: string,
    newStatus: TicketStatus,
    operator?: string,
    notes?: string,
    extraPatch?: TicketPatchInput
  ): Promise<TicketAdvanceResult>;
  clear(): Promise<void>;
  count(): Promise<number>;
}
