/**
 * 获客执行域服务（v0.4 获客专题）
 *
 * 本文件是挖掘引擎与建联执行器的编排入口：
 * - 自动化配置：唯一真值持久化在 userData/mining-config.json（非敏感，无需 safeStorage）；
 * - 批次状态：单批次互斥（Running 时拒绝新 run），abort 置暂停标记；
 * - run / confirmSend 的真实实现在 A01（collectors）/ A02（engagers）节点接线，
 *   本骨架先行，未接线前调用抛出 NotImplemented。
 */

import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
import type {
  MiningAutomationConfig,
  MiningCruiseStatus,
} from '../../shared/contract';

const DEFAULT_CONFIG: MiningAutomationConfig = {
  level: 'L1',
  activeHours: [9, 21],
  dailyLimit: 30,
  minIntervalSec: 90,
  maxIntervalSec: 300,
};

// ---------- 自动化配置（主进程唯一真值） ----------

let cachedConfig: MiningAutomationConfig | null = null;

function configPath(): string {
  return path.join(app.getPath('userData'), 'mining-config.json');
}

function readConfigFromDisk(): MiningAutomationConfig {
  try {
    const raw = fs.readFileSync(configPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<MiningAutomationConfig>;
    return {
      level: parsed.level ?? DEFAULT_CONFIG.level,
      activeHours: Array.isArray(parsed.activeHours) && parsed.activeHours.length === 2
        ? [Number(parsed.activeHours[0]) || 0, Number(parsed.activeHours[1]) || 24]
        : DEFAULT_CONFIG.activeHours,
      dailyLimit: Number(parsed.dailyLimit) || DEFAULT_CONFIG.dailyLimit,
      minIntervalSec: Number(parsed.minIntervalSec) || DEFAULT_CONFIG.minIntervalSec,
      maxIntervalSec: Number(parsed.maxIntervalSec) || DEFAULT_CONFIG.maxIntervalSec,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function miningGetConfig(): MiningAutomationConfig {
  if (!cachedConfig) cachedConfig = readConfigFromDisk();
  return cachedConfig;
}

export function miningSaveConfig(config: Partial<MiningAutomationConfig>): MiningAutomationConfig {
  const merged: MiningAutomationConfig = {
    level: config.level ?? miningGetConfig().level,
    activeHours: config.activeHours ?? miningGetConfig().activeHours,
    dailyLimit: config.dailyLimit ?? miningGetConfig().dailyLimit,
    minIntervalSec: config.minIntervalSec ?? miningGetConfig().minIntervalSec,
    maxIntervalSec: config.maxIntervalSec ?? miningGetConfig().maxIntervalSec,
  };
  fs.writeFileSync(configPath(), JSON.stringify(merged, null, 2), 'utf-8');
  cachedConfig = merged;
  return merged;
}

// ---------- 巡航挖掘（v0.4.3 委托 cruise.ts） ----------

import { getOrCreateContainer, runJs, sleepWaitUrl } from '../publish/browser/container';
import { accountGet } from '../accounts/account-store';
import { checkCooldown } from './rhythm';
import {
  isRunning,
  shouldAbort,
  startRun,
  finishRun,
  requestAbort,
  getCruiseStatus,
  miningRun as miningRunCruise,
  waitVisible,
} from './cruise';

export { isRunning, shouldAbort, startRun, finishRun, requestAbort };
export { runSelfTest } from './self-test';

/** 每日浏览详情页上限（拟人保护：一天盯盘进详情页不超过 120 个） */
const DAILY_DETAIL_CAP = 120;

/**
 * 巡航批次入口：注入拟人保护限制（工作时段白名单 + 每日详情页上限 + 节奏会话冷却）。
 * limits.onDetailVisited 由巡航引擎在每个详情页开始时回调，这里累计持久化；
 * limits.getDetailsToday 桥接每日计数供节奏状态（RhythmStatus）实时透出。
 * 手动两步模式（targets 全部带 drill=true）：用户手动指定当前浏览器页面，跳过时段白名单与每日上限；
 * 节奏会话冷却不豁免（保护语义针对账号会话本身，T-AC-003 · ADR-0023）。
 */
export async function miningRun(input: import('../../shared/contract').MiningRunInput) {
  const config = miningGetConfig();
  const state = loadState();
  const manual =
    input.targets.length > 0 && input.targets.every((t) => t.drill);
  // 节奏会话冷却：上一会话结束后同账号 10~20min（随机取定）内拒绝新批次，
  // 到点前直接拒绝并报剩余时间（mining-rhythm.json 持久化，重启不绕过）
  const targetAccountIds = [
    ...new Set(input.targets.map((t) => t.accountId).filter((v): v is string => Boolean(v))),
  ];
  const cooldown = checkCooldown(targetAccountIds, Date.now());
  if (cooldown.blocked) {
    const remainMin = Math.max(1, Math.ceil(cooldown.remainingMs / 60000));
    throw new Error(
      `上一会话结束后的拟人冷却未到（剩余约 ${remainMin} 分钟）——让账号休息一会儿，到点后再启动`
    );
  }
  const detailsToday = state.detailsToday;
  if (!manual && detailsToday >= DAILY_DETAIL_CAP) {
    throw new Error(
      `已达每日浏览详情页上限（${DAILY_DETAIL_CAP} 个，拟人保护）——明日再试或调低挖掘频率`
    );
  }
  return miningRunCruise(input, {
    activeHours: manual ? [0, 24] : config.activeHours,
    dailyDetailCap: DAILY_DETAIL_CAP,
    onDetailVisited: () => {
      const st = loadState();
      st.detailsToday += 1;
      saveState();
    },
    getDetailsToday: () => loadState().detailsToday,
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function randBetween(min: number, max: number): number {
  return Math.floor(min + Math.random() * Math.max(1, max - min));
}

export function miningAbort(): void {
  requestAbort();
}

export function miningCruiseStatus(): MiningCruiseStatus {
  return getCruiseStatus();
}

export { pullShots, getShotImage, reportShotAnalysis } from './shot-queue';
export { getCaptchaState, resolveCaptcha } from './cruise';
export { evidenceCaptureCurrent as captureEvidence } from './evidence';
export { miningIntake } from './intake';
export type { MiningIntakeInput, MiningIntakeOutcome } from '../../shared/contract';

// ---------- 建联执行（A02 接线：守卫流水线 + 执行器 + 确认队列 + 建联登记） ----------

import { commentLeadList, commentLeadAdvance, commentLeadAppendLog, commentLeadGet } from '../sqlite';
import { runGuards } from './negative-list';
import { getEngager } from './engagers';
import type {
  MiningPendingAction,
  CommentLeadRecord,
  CommentLeadStage,
} from '../../shared/contract';

const todayStr = () => new Date().toISOString().slice(0, 10);

/** 执行状态持久化（今日发送计数 + 待确认队列 + 今日详情页计数；非敏感，JSON 落盘） */
interface MiningState {
  date: string;
  sentToday: number;
  pending: MiningPendingAction[];
  /** 今日已浏览详情页数（日上限拟人保护；持久化防重启绕过，T-AC-003 加固） */
  detailsToday: number;
}

let stateCache: MiningState | null = null;

function statePath(): string {
  return path.join(app.getPath('userData'), 'mining-state.json');
}

function loadState(): MiningState {
  const today = todayStr();
  // 缓存命中也要检查跨天：桌面端长期驻留，跨天后 sentToday/detailsToday 必须清零（原实现只在首次读盘时判定）
  if (stateCache) {
    if (stateCache.date !== today) {
      stateCache = { date: today, sentToday: 0, pending: stateCache.pending, detailsToday: 0 };
      saveState();
    }
    return stateCache;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(), 'utf-8')) as Partial<MiningState>;
    stateCache = {
      // 跨天计数清零
      sentToday: raw.date === today ? Number(raw.sentToday) || 0 : 0,
      date: today,
      pending: Array.isArray(raw.pending) ? raw.pending : [],
      // 今日详情页计数跨天清零（日上限口径不变，仅补齐持久化）
      detailsToday: raw.date === today ? Number(raw.detailsToday) || 0 : 0,
    };
  } catch {
    stateCache = { date: today, sentToday: 0, pending: [], detailsToday: 0 };
  }
  return stateCache;
}

function saveState(): void {
  if (!stateCache) return;
  // 原子写入：先写临时文件再 rename，避免崩溃时文件损坏
  const tmp = statePath() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(stateCache, null, 2), 'utf-8');
    fs.renameSync(tmp, statePath());
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
  }
}

export function miningPendingActions(): MiningPendingAction[] {
  return loadState().pending;
}

/** 忽略一条待确认项（不入库发送，从队列移除） */
export function miningDismissPending(commentLeadId: string, kind: 'reply' | 'dm'): void {
  const state = loadState();
  state.pending = state.pending.filter(
    (p) => !(p.commentLeadId === commentLeadId && p.kind === kind)
  );
  saveState();
}

/** 在账号会话容器内执行互动脚本（加载目标页 → 等待 → 注入脚本） */
async function engageViaContainer(
  lead: CommentLeadRecord,
  script: string
): Promise<{ ok: boolean; reason?: string }> {
  const accountId = lead.channelAccountId ?? 'mining-public';
  const account = lead.channelAccountId ? accountGet(lead.channelAccountId) : null;
  if (lead.channelAccountId && !account) {
    return { ok: false, reason: `账号 ${lead.channelAccountId} 不存在` };
  }
  const container = getOrCreateContainer(
    accountId,
    account?.name ?? '公域巡逻',
    account?.platform ?? lead.platform,
    // 与浏览器列共享会话：复用用户手动浏览时的登录态
    { embedded: true, partition: 'persist:embed-browser' }
  );
  container.win.show();
  container.win.focus();
  if (!(await waitVisible(container.accountId))) {
    return { ok: false, reason: '执行窗被关闭/隐藏，无法执行（前台可见铁律）' };
  }
  const targetUrl = lead.contentRef || undefined;
  // 无原帖链接时禁止盲发：脚本会在容器停留的任意页面上执行，必然失败且可能误操作
  if (!targetUrl) {
    return { ok: false, reason: '该线索没有原帖链接，无法定位回复入口（请从带链接的线索发送）' };
  }
  try {
    container.state = 'navigating';
    await container.win.loadURL(targetUrl);
    await sleepWaitUrl(container, 3000);
    const raw: unknown = await runJs(container, script);
    const result = raw as { ok?: boolean; reason?: string } | null;
    if (result && result.ok === false) return { ok: false, reason: result.reason ?? '页面脚本返回失败' };
    return { ok: true };
  } finally {
    // 执行完毕收起执行现场（内嵌视图摘除），把浏览器列还给用户
    try { if (container.embedded && container.attached) container.win.hide(); } catch {}
  }
}

async function sendEngagement(
  lead: CommentLeadRecord,
  kind: 'reply' | 'dm',
  text: string
): Promise<{ ok: boolean; reason?: string }> {
  const engager = getEngager(lead.platform);
  if (!engager) return { ok: false, reason: `${lead.platform} 无执行器（公众号等无互动 API 渠道不支持）` };
  const script = kind === 'reply' ? engager.fillReplyScript(text) : engager.sendDmScript(text);
  return engageViaContainer(lead, script);
}

function requireSentable(lead: CommentLeadRecord | null): lead is CommentLeadRecord {
  return lead !== null;
}

/** 确认发送（reply / dm 均走此通道；守卫全过后经执行器发送并推进阶段） */
export async function miningConfirmSend(
  id: string,
  kind: 'reply' | 'dm',
  text: string
): Promise<CommentLeadRecord> {
  const lead = commentLeadGet(id);
  if (!requireSentable(lead)) throw new Error(`评论线索 ${id} 不存在`);

  const config = miningGetConfig();
  const state = loadState();
  const guard = runGuards(text, config, state.sentToday);
  if (!guard.ok) {
    commentLeadAppendLog(id, { at: new Date().toISOString(), action: 'pause', detail: `发送被守卫拦截：${guard.reason}` });
    throw new Error(`守卫拦截：${guard.reason}`);
  }

  const result = await sendEngagement(lead, kind, text);
  if (!result.ok) {
    commentLeadAppendLog(id, { at: new Date().toISOString(), action: 'error', detail: `${kind === 'reply' ? '回复' : '私信'}发送失败`, result: result.reason });
    throw new Error(result.reason ?? '发送失败');
  }

  state.sentToday += 1;
  // 清掉队列中同 id 同 kind 的待确认项
  state.pending = state.pending.filter((p) => !(p.commentLeadId === id && p.kind === kind));
  saveState();

  const toStage: CommentLeadStage = kind === 'reply' ? 'Replied' : 'Messaged';
  const log = {
    at: new Date().toISOString(),
    action: kind,
    detail: (kind === 'reply' ? '公屏回复：' : '私信发送：') + text.slice(0, 80),
    result: '已发送（用户确认）',
  } as const;
  return commentLeadAdvance(id, toStage, log);
}

/** 建联登记（拿到联系方式/加微后由用户标记；轨迹留存联系方式摘要） */
export function miningMarkContacted(id: string, contact: string): CommentLeadRecord {
  const lead = commentLeadGet(id);
  if (!requireSentable(lead)) throw new Error(`评论线索 ${id} 不存在`);
  return commentLeadAdvance(id, 'Contacted', {
    at: new Date().toISOString(),
    action: 'dm',
    detail: '建联成功：已拿到联系方式',
    result: contact.slice(0, 60),
  });
}

/** 执行一轮公屏回复：New 线索按等级分流（L0 跳过 / L1 入确认队列 / L2 守卫后自动发送） */
export async function miningRunEngagement(): Promise<{
  attempted: number;
  sent: number;
  queued: number;
  skipped: number;
  failures: { platform: string; reason: string }[];
}> {
  const config = miningGetConfig();
  const state = loadState();
  // v0.4.2：挖掘范围 = 公域，公域平台无执行器——自动互动仅对有执行器的平台生效，
  // 其余记 skipped 并写轨迹（人工复制话术 + 手动标记阶段）
  const targets = commentLeadList({ stage: 'New' }).filter((l) => l.suggestedReply);
  let sent = 0;
  let queued = 0;
  let skipped = 0;
  const failures: { platform: string; reason: string }[] = [];

  for (const lead of targets) {
    if (!getEngager(lead.platform)) {
      skipped += 1;
      commentLeadAppendLog(lead.id, {
        at: new Date().toISOString(),
        action: 'pause',
        detail: '该平台暂不支持自动互动，请复制话术到平台人工执行后手动标记阶段',
      });
      continue;
    }
    if (config.level === 'L0') {
      skipped += 1;
      continue;
    }

    const guard = runGuards(lead.suggestedReply, config, state.sentToday);
    if (!guard.ok) {
      failures.push({ platform: lead.platform, reason: `${lead.authorName}：${guard.reason}` });
      commentLeadAppendLog(lead.id, {
        at: new Date().toISOString(),
        action: 'pause',
        detail: `回复被守卫拦截：${guard.reason}`,
      });
      continue;
    }

    if (config.level === 'L1') {
      // 入确认队列（同 id+kind+platform 去重）
      if (!state.pending.some((p) => p.commentLeadId === lead.id && p.kind === 'reply' && p.platform === lead.platform)) {
        state.pending.push({
          commentLeadId: lead.id,
          kind: 'reply',
          platform: lead.platform,
          authorName: lead.authorName,
          text: lead.suggestedReply,
          createdAt: new Date().toISOString(),
        });
      }
      queued += 1;
      continue;
    }

    // L2：守卫全过，自动发送
    const result = await sendEngagement(lead, 'reply', lead.suggestedReply);
    if (!result.ok) {
      failures.push({ platform: lead.platform, reason: `${lead.authorName}：${result.reason ?? '发送失败'}` });
      commentLeadAppendLog(lead.id, {
        at: new Date().toISOString(),
        action: 'error',
        detail: 'L2 自动回复失败',
        result: result.reason,
      });
      continue;
    }
    state.sentToday += 1;
    sent += 1;
    commentLeadAdvance(lead.id, 'Replied', {
      at: new Date().toISOString(),
      action: 'reply',
      detail: `L2 自动回复：${lead.suggestedReply.slice(0, 80)}`,
      result: '已发送（守卫全过）',
    });
    // 守卫间隔（随机睡眠，分片以支持快速中断）
    const waitMs = randBetween(config.minIntervalSec, config.maxIntervalSec) * 1000;
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      if (shouldAbort()) break;
      await sleep(500);
    }
  }

  saveState();
  return { attempted: targets.length, sent, queued, skipped, failures };
}
