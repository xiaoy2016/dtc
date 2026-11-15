/**
 * 拟人节奏控制器（T-AC-003 · ADR-0023）
 *
 * 职责：巡航随机化决策的唯一 owner——cruise 主循环只向本模块索要
 * 「下一步等多久 / 滚多少 / 是否回滚 / 会话还剩多久」，不再散落 Math.random。
 * 随机分布层叠加在既有工作时段白名单 + 每日详情页上限之上（不替换，
 * 见 mining/index.ts 限频口径）；采集铁律不破（不动截图/OCR 管线）。
 *
 * 全部默认参数集中在 DEFAULT_RHYTHM（保守取值，注释即口径）；暂不做 UI 配置面。
 * 所有分布函数可注入 rng（[0,1) 均匀随机源）便于单测；生产默认 Math.random。
 *
 * 会话语义：单 run 启动时随机取定会话时长上限（25~40min）与冷却时长（10~20min），
 * 整批恒定；到点在页面边界优雅收尾（当前页处理完即停）；批次收尾登记同账号冷却
 * （持久化 mining-rhythm.json，重启不绕过），下一批次在冷却截止前直接拒绝。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { DEFAULT_RHYTHM } from './types';
import type { RhythmParams, RhythmStatus } from './types';

// 默认参数常量随类型落 types.ts（纯模块，前端可引用）；此处 re-export 维持 rhythm 域单一入口
export { DEFAULT_RHYTHM };

/** 随机源（[0,1) 均匀；测试注入固定序列实现确定性断言） */
export type Rng = () => number;

// ---------- 基础分布 ----------

/** [min,max] 均匀取值（浮点） */
export function uniform(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

/** 对数正态偏态离散度（0.55：中位数两侧 ~2σ 覆盖 8s~45s 取值域，钳制兜底） */
const LOG_NORMAL_SIGMA = 0.55;

/**
 * 对数正态偏态停留（Box-Muller）：中位数 medianMs，钳制到 [minMs, maxMs]。
 * 偏态形态 = 多数取值偏短 + 少量显著长停留（真人阅读分布），与均匀分布区别开。
 */
export function logNormalStay(rng: Rng, minMs: number, maxMs: number, medianMs: number): number {
  const u1 = Math.max(rng(), 1e-9); // ln(0) 防护
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const v = medianMs * Math.exp(LOG_NORMAL_SIGMA * z);
  return Math.min(maxMs, Math.max(minMs, v));
}

/** [min,max] 均匀取整（px 用） */
function uniformInt(rng: Rng, min: number, max: number): number {
  return Math.round(uniform(rng, min, max));
}

// ---------- 巡航决策组（cruise 每 run 建一个实例，循环内只调它） ----------

/** 巡航循环可索取的全部随机化决策（集中面：cruise 不再出现 Math.random） */
export interface RhythmDecisions {
  /** 列表/搜索页落地短停留（均匀 2~4s） */
  listStayMs(): number;
  /** 详情页落地阅读停留（对数正态 8~45s，中位 ~15s；同一 URL 二次进入无豁免） */
  detailStayMs(): number;
  /** 单步滚动：步长 300~900px + 步间停顿 0.5~2.5s */
  scrollStep(): { stepPx: number; pauseMs: number };
  /** 是否回滚（~10% 概率）+ 幅度与停顿；back=false 时 px/pauseMs 为 0 */
  scrollBack(): { back: boolean; px: number; pauseMs: number };
  /** 页面间导航间隔（均匀 2~8s） */
  navigateGapMs(): number;
  /** 验证码人工处理恢复后的放慢间隔（均匀 4~8s） */
  resumeCalmMs(): number;
}

export function createRhythm(params: RhythmParams = DEFAULT_RHYTHM, rng: Rng = Math.random): RhythmDecisions {
  return {
    listStayMs: () => uniform(rng, params.listStay.minMs, params.listStay.maxMs),
    detailStayMs: () => logNormalStay(rng, params.detailStay.minMs, params.detailStay.maxMs, params.detailStay.medianMs),
    scrollStep: () => ({
      stepPx: uniformInt(rng, params.scroll.stepMinPx, params.scroll.stepMaxPx),
      pauseMs: uniform(rng, params.scroll.intervalMinMs, params.scroll.intervalMaxMs),
    }),
    scrollBack: () => {
      if (rng() >= params.scrollBack.probability) return { back: false, px: 0, pauseMs: 0 };
      return {
        back: true,
        px: uniformInt(rng, params.scrollBack.minPx, params.scrollBack.maxPx),
        pauseMs: uniform(rng, params.scrollBack.pauseMinMs, params.scrollBack.pauseMaxMs),
      };
    },
    navigateGapMs: () => uniform(rng, params.navigateGap.minMs, params.navigateGap.maxMs),
    resumeCalmMs: () => uniform(rng, params.resumeCalm.minMs, params.resumeCalm.maxMs),
  };
}

// ---------- 单会话时长与冷却 ----------

/** 单会话计划（miningRun 启动时取定，整批恒定） */
export interface RhythmSessionPlan {
  /** 本次取定的会话时长上限（ms） */
  sessionMs: number;
  /** 会话截止时间戳（epoch ms；到点在页面边界优雅收尾） */
  sessionDeadline: number;
  /** 本次取定的会话结束冷却时长（ms） */
  cooldownMs: number;
}

/** 启动时随机取定会话时长与冷却时长（sessionMs/cooldownMs 各自四舍五入到整 ms） */
export function planRhythmSession(
  now: number,
  params: RhythmParams = DEFAULT_RHYTHM,
  rng: Rng = Math.random
): RhythmSessionPlan {
  const sessionMs = Math.round(uniform(rng, params.session.minMs, params.session.maxMs));
  const cooldownMs = Math.round(uniform(rng, params.cooldown.minMs, params.cooldown.maxMs));
  return { sessionMs, sessionDeadline: now + sessionMs, cooldownMs };
}

/** 会话到点判定（cruise 在页面边界检查：当前页处理完即停，不中途硬断） */
export function sessionExpired(plan: RhythmSessionPlan, now: number): boolean {
  return now >= plan.sessionDeadline;
}

// 冷却持久化（userData/mining-rhythm.json）：重启不绕过冷却；读盘时剪除过期项
interface PersistedCooldowns {
  /** 账号 id → 冷却截止（epoch ms） */
  cooldowns: Record<string, number>;
}

let cooldownCache: Map<string, number> | null = null;

function rhythmStatePath(): string {
  return path.join(app.getPath('userData'), 'mining-rhythm.json');
}

function loadCooldowns(): Map<string, number> {
  if (cooldownCache) return cooldownCache;
  const map = new Map<string, number>();
  try {
    const raw = JSON.parse(fs.readFileSync(rhythmStatePath(), 'utf-8')) as Partial<PersistedCooldowns>;
    if (raw.cooldowns && typeof raw.cooldowns === 'object') {
      for (const [id, until] of Object.entries(raw.cooldowns)) {
        if (typeof until === 'number' && until > Date.now()) map.set(id, until);
      }
    }
  } catch {
    // 文件不存在/损坏：从空冷却开始
  }
  cooldownCache = map;
  return map;
}

function persistCooldowns(): void {
  if (!cooldownCache) return;
  try {
    const now = Date.now();
    const data: PersistedCooldowns = { cooldowns: {} };
    for (const [id, until] of cooldownCache) {
      if (until > now) data.cooldowns[id] = until; // 落盘前剪除过期项
    }
    fs.writeFileSync(rhythmStatePath(), JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // 写盘失败不阻断（冷却只在内存中生效至进程退出）
  }
}

export interface CooldownCheck {
  /** 任一账号在冷却期内 */
  blocked: boolean;
  /** 距最近冷却截止的剩余毫秒（blocked=false 时 0） */
  remainingMs: number;
  /** 生效中最近的冷却截止（epoch ms；无冷却 0） */
  cooldownUntil: number;
}

/** 冷却检查：任一账号命中即拒绝（miningRun 入口调用，先于日上限检查） */
export function checkCooldown(accountIds: string[], now = Date.now()): CooldownCheck {
  const cooldowns = loadCooldowns();
  let latest = 0;
  for (const id of accountIds) {
    const until = cooldowns.get(id) ?? 0;
    if (until > latest) latest = until;
  }
  if (latest <= now) return { blocked: false, remainingMs: 0, cooldownUntil: 0 };
  return { blocked: true, remainingMs: latest - now, cooldownUntil: latest };
}

/**
 * 会话收尾：对本次涉及的账号登记冷却（now + plan.cooldownMs），持久化并返回冷却截止。
 * 只在批次实际浏览 ≥1 页时由 cruise finally 调用；accountIds 为空（纯公域巡逻）不登记。
 */
export function endRhythmSession(plan: RhythmSessionPlan, accountIds: string[], now = Date.now()): number {
  const until = now + plan.cooldownMs;
  if (accountIds.length > 0) {
    const cooldowns = loadCooldowns();
    for (const id of accountIds) {
      cooldowns.set(id, Math.max(cooldowns.get(id) ?? 0, until));
    }
    persistCooldowns();
  }
  return until;
}

/** 可观测状态组装（detailsToday/dailyDetailCap 由调用方注入——cruise 经 limits 桥接） */
export function buildRhythmStatus(input: {
  plan: RhythmSessionPlan | null;
  accountIds: string[];
  detailsToday: number;
  dailyDetailCap: number;
  params?: RhythmParams;
  now?: number;
}): RhythmStatus {
  const now = input.now ?? Date.now();
  return {
    sessionMs: input.plan?.sessionMs ?? 0,
    sessionDeadline: input.plan?.sessionDeadline ?? 0,
    cooldownMs: input.plan?.cooldownMs ?? 0,
    cooldownUntil: checkCooldown(input.accountIds, now).cooldownUntil,
    detailsToday: input.detailsToday,
    dailyDetailCap: input.dailyDetailCap,
    params: input.params ?? DEFAULT_RHYTHM,
  };
}
