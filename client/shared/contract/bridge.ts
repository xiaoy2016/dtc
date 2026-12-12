/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 桥接聚合域（BridgeApi + 全局运行日志）。
 * BridgeApi 聚合各域 Api（渲染层 window.bridge 的唯一类型来源）。
 */
import type {
  AppInfo,
  DialogApi,
  FsApi,
  NotifyApi,
  SecureStoreApi,
  ShellApi,
  StoreApi,
  WindowApi,
} from './common';
import type { LeadApi } from './lead';
import type { CommentLeadApi } from './comment-lead';
import type { CollectApi } from './collect';
import type { TicketApi } from './ticket';
import type { ContractApi } from './contract';
import type { CoverImageApi } from './cover';
import type { ActionTaskApi } from './action-task';
import type { CampaignApi } from './campaign';

export interface BridgeApi {
  /** 渲染层环境标识：true = 运行在 Electron 桌面端 */
  readonly isElectron: boolean;
  getAppInfo(): Promise<AppInfo>;
  /** 数据生命周期（T-07-005，ADR-0016）：到期清点与确认后清理 */
  readonly lifecycle: {
    preview(): Promise<{
      cutoffs: { raw: string; digest: string; session: string; audit: string };
      counts: {
        rawLogs: number; evidenceRows: number; evidenceFiles: number;
        digests: number; sessions: number; checkpoints: number; audit: number;
      };
      totalRows: number; totalFiles: number;
    }>;
    purge(): Promise<{
      counts: {
        rawLogs: number; evidenceRows: number; evidenceFiles: number;
        digests: number; sessions: number; checkpoints: number; audit: number;
      };
      deletedFiles: string[];
      purgedAt: string;
    }>;
  };
  /** T-07-007 统一审计追踪（ADR-0018）：执行链查询（只读） */
  readonly audit: {
    query(query?: {
      entityType?: string;
      entityId?: string;
      operationId?: string;
      action?: string;
      from?: string;
      to?: string;
      limit?: number;
    }): Promise<Array<{
      id: string; ts: string;
      actor: string; entry: string; action: string;
      entityType: string; entityId: string;
      operationId: string; confirmId: string;
      beforeSummary: Record<string, unknown>; afterSummary: Record<string, unknown>;
      result: string; errorCode: string;
    }>>;
  };
  /** T-07-008 备份与恢复（ADR-0019）：清点 + 恢复（主进程确认卡二次确认） */
  readonly backup: {
    list(): Promise<Array<{ file: string; kind: string; bytes: number; createdAt: string }>>;
    restore(file: string): Promise<{
      cancelled?: boolean;
      restoredFrom?: string;
      brokenFile?: string;
      migratedToVersion?: number;
    }>;
  };
  readonly store: StoreApi;
  readonly secure: SecureStoreApi;
  readonly notify: NotifyApi;
  readonly window: WindowApi;
  readonly dialog: DialogApi;
  readonly fs: FsApi;
  readonly shell: ShellApi;
  readonly lead: LeadApi;
  /** v17.8 用户行动任务（WorkBuddy 建、用户执行并改状态） */
  readonly actionTask: ActionTaskApi;
  /** v22 获客意图（执行台主线）：WorkBuddy 下发，客户端记录执行 */
  readonly campaign: CampaignApi;
  readonly ticket: TicketApi;
  readonly contract: ContractApi;
  readonly cover: CoverImageApi;
  readonly commentLead: CommentLeadApi;
  /** 采集执行台（任务 + 采集产物 + 全链溯源，只读） */
  readonly collect: CollectApi;
  /** v2 全局运行日志（落盘文件，按日期+大小滚动；前端/内部统一经此留痕） */
  readonly log: LogApi;
}

/** 一次日志写入的幂等结果（dev 通道返回；打包/no-op 时 written=false） */
export interface LogResult {
  written: boolean;
  duplicate: boolean;
  opId: string;
  /** 技术层调用链 id（辅助，不是业务验证主线） */
  traceId: string;
  /** 业务实体 id（线索/任务/工单/合同，验证主线） */
  bizId: string;
}

/** 全局运行日志 API：写一条 / 读回全部 / 列文件 / 取目录 / 新建调用链 id */
export interface LogApi {
  /** 写一条日志；bizId 是业务验证主线，opId 幂等去重，traceId 仅技术辅助 */
  write(
    level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR',
    scope: string, step: string, data?: unknown,
    opId?: string, traceId?: string, bizId?: string,
  ): Promise<LogResult>;
  /** 读回日志；传 bizId 按业务实体聚合（主线），传 traceId 按调用链过滤（技术辅助） */
  read(opts?: { bizId?: string; traceId?: string }): Promise<string>;
  files(): Promise<string[]>;
  dir(): Promise<string>;
  /** 生成全局唯一 traceId（本地生成，不依赖主进程） */
  newTraceId(): string;
}
