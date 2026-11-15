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

// ---------- 线索质检入库闸门统计（T-AC-006 · 共享结构纪律同 ShotMetrics） ----------

/** 闸门批次统计（created=新建线索 / updatedEvidence=命中线索追加证据 / dedupHits=命中既有线索未新建 / idempotentSkips=同证据重复提交静默跳过） */
export interface MiningIntakeStats {
  created: number;
  updatedEvidence: number;
  dedupHits: number;
  idempotentSkips: number;
}

/** 空闸门统计（批次起点 / run-state 初始 cruiseStatus 用） */
export function zeroIntakeStats(): MiningIntakeStats {
  return { created: 0, updatedEvidence: 0, dedupHits: 0, idempotentSkips: 0 };
}

// ---------- 断点记忆 content-cursor（T-AC-004 · ADR-0024；共享结构纪律同 ShotMeta） ----------

/**
 * 内容单元游标记录（导航层「已浏览」记忆单元；T-AC-005 指纹表同源内容键）。
 * 持久化于 userData/mining-cursor.json，按「账号|platform」二维分组。
 */
export interface ContentCursorEntry {
  /** 内容键（normalizeContentKey 归一化 URL：origin+pathname，去参数/fragment） */
  contentId: string;
  /** 最近一次完整浏览时间（ISO） */
  lastCapturedAt: string;
  /** 记录时的批次 runId */
  runId: string;
  /** 评论采集进度（现有采集无评论分页语义，null 占位；分页续采留 T-AC-005 后扩展） */
  commentCursor: string | null;
}

// ---------- 截图指纹去重（T-AC-005 · ADR-0025；共享结构纪律同 ShotMeta） ----------

/**
 * 内容截图指纹记录（截图层第二道防线：内容进了队列也不重复截图）。
 * 键 = normalizeContentKey 归一化 URL（复用 T-AC-004 content-cursor 的键生成导出）
 * + sourceKind，持久化于 userData/mining-fingerprint.json，按「账号|platform」二维分组。
 */
export interface ShotFingerprintEntry {
  /** 内容键（与 content-cursor 同源：normalizeContentKey 归一化 URL） */
  contentId: string;
  /** 指纹覆盖的截图形态（仅 detail/comment 进指纹；feed/search 入口页不拦不记） */
  sourceKind: 'detail' | 'comment';
  /** 最近一次截图时间（ISO；detail 24h 新鲜期判定依据） */
  lastShotAt: string;
  /** 累计截图段数（comment 段数上限判定依据） */
  shotCount: number;
  /** 最近一次截图所在批次 runId */
  runId: string;
}

// ---------- 拟人节奏（T-AC-003 · ADR-0023；共享结构纪律同 ShotMeta） ----------

/** 节奏参数（全部 ms / px；保守默认，注释即口径——DEFAULT_RHYTHM 实现在 rhythm.ts） */
export interface RhythmParams {
  /** 详情页落地停留：对数正态偏态的钳制下限/上限与中位数（真人阅读分布，非均匀） */
  detailStay: { minMs: number; maxMs: number; medianMs: number };
  /** 列表/搜索页落地停留（均匀区间）：扫一眼结果卡片就滚 */
  listStay: { minMs: number; maxMs: number };
  /** 滚动：单步步长（px）与步间停顿（ms）均匀区间 */
  scroll: { stepMinPx: number; stepMaxPx: number; intervalMinMs: number; intervalMaxMs: number };
  /** 回滚（真人回看上面内容）：触发概率与幅度 px、回滚后停顿 ms */
  scrollBack: { probability: number; minPx: number; maxPx: number; pauseMinMs: number; pauseMaxMs: number };
  /** 页面间导航间隔（均匀区间）：批次首页不插入 */
  navigateGap: { minMs: number; maxMs: number };
  /** 验证码/登录墙人工处理恢复后的放慢间隔（均匀区间） */
  resumeCalm: { minMs: number; maxMs: number };
  /** 单会话时长上限：启动时在区间内随机取定值（整批恒定） */
  session: { minMs: number; maxMs: number };
  /** 会话结束冷却：同账号下一批次拒绝窗口（启动时随机取定） */
  cooldown: { minMs: number; maxMs: number };
}

/** 节奏控制器状态组（T-AC-003 可观测：透出 MiningCruiseStatus.rhythm 与 MiningRunSummary.rhythm） */
export interface RhythmStatus {
  /** 本 run 取定的会话时长上限（ms；无会话时 0） */
  sessionMs: number;
  /** 本 run 会话截止时间戳（epoch ms；无会话时 0） */
  sessionDeadline: number;
  /** 本 run 取定的会话结束冷却时长（ms；无会话时 0） */
  cooldownMs: number;
  /** 生效中的最近冷却截止（epoch ms；0 = 无冷却） */
  cooldownUntil: number;
  /** 今日已浏览详情页数（与每日上限对照） */
  detailsToday: number;
  /** 每日浏览详情页上限（0 = 未注入） */
  dailyDetailCap: number;
  /** 节奏参数快照（当前 = DEFAULT_RHYTHM，暂无 UI 配置面） */
  params: RhythmParams;
}

/** 节奏参数默认值（保守取值，注释即口径；决策实现见 rhythm.ts。落本纯模块：前端可无 electron 引用） */
export const DEFAULT_RHYTHM: RhythmParams = {
  // 详情页停留：对数正态偏态 8~45s、中位数 ~15s——多数页面停留不长，偶尔
  // 遇到感兴趣的内容停留显著更久（真人阅读分布形态，非均匀）
  detailStay: { minMs: 8_000, maxMs: 45_000, medianMs: 15_000 },
  // 列表/搜索页只扫结果卡片：2~4s 短停留（承接原实现口径）
  listStay: { minMs: 2_000, maxMs: 4_000 },
  // 滚动小步快看：步长 300~900px、步间 0.5~2.5s（评论区一屏一屏看）
  scroll: { stepMinPx: 300, stepMaxPx: 900, intervalMinMs: 500, intervalMaxMs: 2_500 },
  // ~10% 概率回滚 150~350px 回看上面内容，回滚后停 400~900ms（真人回看）
  scrollBack: { probability: 0.1, minPx: 150, maxPx: 350, pauseMinMs: 400, pauseMaxMs: 900 },
  // 翻页间隔 2~8s 均匀：页面之间歇口气再点开下一个（批次首页不插入）
  navigateGap: { minMs: 2_000, maxMs: 8_000 },
  // 验证码/登录墙人工处理刚过：4~8s 放慢恢复（风控敏感期不立刻猛滚，承接原口径）
  resumeCalm: { minMs: 4_000, maxMs: 8_000 },
  // 单会话时长 25~40min（启动随机取定）：到点在页面边界优雅收尾，不中途硬断
  session: { minMs: 25 * 60_000, maxMs: 40 * 60_000 },
  // 会话结束冷却 10~20min（随机取定）：同账号下一批次在此之前直接拒绝
  cooldown: { minMs: 10 * 60_000, maxMs: 20 * 60_000 },
};

/** 空闲态节奏状态（run-state 初始 cruiseStatus 用） */
export function zeroRhythm(): RhythmStatus {
  return {
    sessionMs: 0,
    sessionDeadline: 0,
    cooldownMs: 0,
    cooldownUntil: 0,
    detailsToday: 0,
    dailyDetailCap: 0,
    params: DEFAULT_RHYTHM,
  };
}
