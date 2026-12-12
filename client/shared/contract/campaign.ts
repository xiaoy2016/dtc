/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 获客意图域（v22 执行台主线）。
 */

/* ------------------------------ v22 获客意图（执行台主线） ------------------------------ */

/** 获客意图状态机：active（进行中）→ done（达成）| archived（归档） */
export type CampaignStatus = 'active' | 'done' | 'archived';

/** 运行时枚举表（IPC/MCP 参数校验共用，与上方联合类型保持同源） */
export const CAMPAIGN_STATUS = ['active', 'done', 'archived'] as const;

/** 获客意图行（与 campaigns 表一一对应）：WorkBuddy 下发 name/goal，客户端记录执行 */
export interface Campaign {
  id: string;
  /** 意图是什么（如「YouTube 找冻干设备需求客户」） */
  name: string;
  /** 怎么做——WorkBuddy 下发的执行说明/策略 */
  goal: string;
  status: CampaignStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** 执行统计（列表查询聚合）：动作总数 / 已完成动作数 / 采集记录数 */
  actionTotal: number;
  actionDone: number;
  snapshotCount: number;
}

/** 获客意图桥接（执行台意图看板用；与 MCP 同表同源） */
export interface CampaignApi {
  list(query?: { status?: CampaignStatus; limit?: number }): Promise<Campaign[]>;
  upsert(input: { id?: string; name: string; goal?: string; status?: CampaignStatus }): Promise<Campaign>;
}
