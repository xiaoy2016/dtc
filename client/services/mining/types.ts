/**
 * 截图管线共享类型（T-AC-002 · ADR-0022）
 *
 * ShotMeta 是截图采集的证据关联地基：T-AC-004 content-cursor 与 T-AC-005 指纹表
 * 直接复用此结构扩展，不另起 inline 形态。IPC 契约经 shared/contract.ts re-export
 * 保持单一事实源；本文件不 import contract（避免环）。
 */

/** 内容来源形态：feed=列表流 / search=搜索页 / detail=内容详情页 / comment=评论区 */
export type ShotSourceKind = 'feed' | 'search' | 'detail' | 'comment';

/** 截图元数据（落盘存证的证据关联单元；内存队列只持此结构，不持 base64 大字段） */
export interface ShotMeta {
  /** run 内唯一 id：shot_<seq>（渲染层 ack 回写与按需读图的关联键） */
  id: string;
  /** 所属批次 runId（落盘目录 / jsonl 存证关联） */
  runId: string;
  platform: string;
  /** 采集账号 id（公域巡逻可空） */
  accountId?: string;
  /** 截图时页面 URL */
  url: string;
  /** 内容来源形态 */
  sourceKind: ShotSourceKind;
  /** 关联内容 id（视频/笔记/帖子；导航层暂未解析，可空） */
  postId?: string;
  /** 落盘文件绝对路径（userData/screenshots/<runId>/） */
  filePath: string;
  /** 截图时间 ISO */
  capturedAt: string;
  /** run 内递增序号（1 起） */
  seq: number;
}

/** 渲染层分析回写载荷（ack 协议；shotId 必须是已 pullShots 拉走的项） */
export interface ShotAnalysisReport {
  shotId: string;
  /** qualified=提取到意向线索 / not_qualified=无意向 / failed=读图/OCR/AI 异常 */
  verdict: 'qualified' | 'not_qualified' | 'failed';
  /** 提取置信度 0~1（qualified 时 = 最高 intentScore/100，可空） */
  confidence?: number;
  /** 提取摘要（可空，前 3 条作者+诉求） */
  summary?: string;
}

/** 截图管线指标组（run 级累计；ocrFailureRate = failed/pulled，pulled=0 记 0） */
export interface ShotMetrics {
  /** 本 run 落盘入队总数 */
  enqueued: number;
  /** 护栏淘汰数（内存队列积压 + 磁盘超限） */
  dropped: number;
  /** 内存队列待拉取数 */
  pending: number;
  /** 渲染层拉走数（与 analyzed 差值 = 分析滞后或丢失） */
  pulled: number;
  /** ack 回写总数（qualified + not_qualified + failed） */
  analyzed: number;
  /** verdict=qualified 数 */
  qualified: number;
  /** verdict=failed 数（not_qualified = analyzed−qualified−failed 可推算） */
  failed: number;
  /** OCR 盯盘健康度：failed/pulled（pulled=0 记 0） */
  ocrFailureRate: number;
}

export function zeroShotMetrics(): ShotMetrics {
  return {
    enqueued: 0,
    dropped: 0,
    pending: 0,
    pulled: 0,
    analyzed: 0,
    qualified: 0,
    failed: 0,
    ocrFailureRate: 0,
  };
}
