/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 合同域（contracts 表 + 状态机推进）。
 */

/* ------------------------------ Contracts 合同 ------------------------------ */

/**
 * 合同状态机（唯一来源，推进守卫在主进程 contract:advance）：
 * 线性流转 Quoted→Signed→Paid→Completed；Terminated 为终态，可从任意非终态进入，
 * Completed / Terminated 均不可再推进。
 */
export type ContractStatus = 'Quoted' | 'Signed' | 'Paid' | 'Completed' | 'Terminated';

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const CONTRACT_STATUS = ['Quoted', 'Signed', 'Paid', 'Completed', 'Terminated'] as const;

export interface ContractRecord {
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

export interface ContractInsertInput {
  id?: string;
  leadId: string;
  customerName: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
}

export interface ContractPatchInput {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: ContractStatus;
  items?: string[];
  cdsDeliveryId?: string | null;
}

export interface ContractListQuery {
  status?: ContractRecord['status'];
  leadId?: string;
}

export interface ContractApi {
  list(query?: ContractListQuery): Promise<ContractRecord[]>;
  get(id: string): Promise<ContractRecord | null>;
  insert(item: ContractInsertInput): Promise<{ id: string }>;
  update(id: string, patch: ContractPatchInput): Promise<void>;
  /** 状态推进：省略 toStatus 按线性下一状态推进；渲染层仅允许显式传 'Terminated' 终止（守卫在主进程） */
  advance(id: string, toStatus?: 'Terminated', operator?: string): Promise<ContractRecord>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
}
