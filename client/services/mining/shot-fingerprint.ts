/**
 * 截图指纹去重（T-AC-005 · ADR-0025）
 *
 * 职责：截图层第二道防线——内容进了下钻队列也不重复截图（captureShot 入队前查，
 * shot-queue 接线）。与 content-cursor（T-AC-004，导航层「已浏览内容不进队列」）
 * 分工边界写入设计稿 §十：cursor 文件丢失/容量淘汰/显式重置后，指纹仍挡住重复
 * 截图；同内容评论区滚动中多次可截，但有段数上限防反复。内容键同源——
 * normalizeContentKey 复用 content-cursor.ts 导出，不重复实现。
 *
 * 判定规则（集中注释：口径即注释，暂无 UI 配置面）：
 * - detail：同内容键 24h 内已截 → 跳过；>24h 视为内容可能更新，允许重截一次并刷新指纹；
 * - comment：同内容键评论段截图默认上限 3 段（防评论区滚动反复截图），达上限跳过，
 *   无时间豁免（次日重跑同一内容仍拦）；
 * - 手动两步模式不豁免（手动详情页同样经 captureShot，防反复）；
 * - feed/search 是入口页非内容单元，不拦不记。
 *
 * 持久化：userData/mining-fingerprint.json（独立文件——run-state 批次级即抛、
 * cursor 是导航层长期记忆、指纹是截图层长期记忆，生命周期不同各持一个文件）；
 * 原子写 tmp + rename；读盘懒加载容错（旧版本无此文件从空开始，天然兼容）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { normalizeContentKey } from './content-cursor';
import type { ShotFingerprintEntry, ShotSourceKind } from './types';

/** detail 指纹新鲜期：同内容键 24h 内已截跳过，过期视为内容可能更新允许重截一次 */
export const DETAIL_FRESH_TTL_MS = 24 * 60 * 60 * 1000;
/** comment 段数上限：同内容键评论区最多截 3 段（防评论区滚动反复截图，无时间豁免） */
export const MAX_COMMENT_SHOTS_PER_CONTENT = 3;
/** 单组（账号|platform）容量护栏：超限淘汰最旧（LRU） */
export const MAX_FINGERPRINT_ENTRIES = 5000;

/** 组键：账号+platform 二维（与 cursor 同构；公域巡逻记 'public'） */
function groupKey(platform: string, accountId?: string): string {
  return `${accountId || 'public'}|${platform}`;
}

/** 组内指纹键：内容键 + 来源形态（detail/comment 各自独立计数） */
function fpKey(contentId: string, sourceKind: 'detail' | 'comment'): string {
  return `${contentId}#${sourceKind}`;
}

/** 判定域：仅 detail/comment 进指纹（feed/search 入口页直接放行） */
function isFingerprintKind(kind: ShotSourceKind): kind is 'detail' | 'comment' {
  return kind === 'detail' || kind === 'comment';
}

/** 指纹文件：{ groups: { [组键]: [entry 按插入序（最旧在前）] } } */
interface PersistedFingerprints {
  groups: Record<string, ShotFingerprintEntry[]>;
}

let cache: Map<string, Map<string, ShotFingerprintEntry>> | null = null;

function fingerprintPath(): string {
  return path.join(app.getPath('userData'), 'mining-fingerprint.json');
}

function loadFingerprints(): Map<string, Map<string, ShotFingerprintEntry>> {
  if (cache) return cache;
  const map = new Map<string, Map<string, ShotFingerprintEntry>>();
  try {
    const raw = JSON.parse(fs.readFileSync(fingerprintPath(), 'utf-8')) as Partial<PersistedFingerprints>;
    const groups = raw.groups && typeof raw.groups === 'object' ? raw.groups : {};
    for (const [gk, entries] of Object.entries(groups)) {
      if (!Array.isArray(entries)) continue;
      const g = new Map<string, ShotFingerprintEntry>();
      for (const e of entries) {
        // 字段缺失/畸形的条目跳过（容错口径与 cursor 一致；sourceKind 异常值按 comment 归位）
        if (!e || typeof e.contentId !== 'string' || !e.contentId) continue;
        const kind = e.sourceKind === 'detail' ? 'detail' : 'comment';
        g.set(fpKey(e.contentId, kind), {
          contentId: e.contentId,
          sourceKind: kind,
          lastShotAt: typeof e.lastShotAt === 'string' ? e.lastShotAt : '',
          shotCount: typeof e.shotCount === 'number' && e.shotCount > 0 ? e.shotCount : 1,
          runId: typeof e.runId === 'string' ? e.runId : '',
        });
      }
      if (g.size > 0) map.set(gk, g);
    }
  } catch {
    // 文件不存在/损坏：从空指纹表开始
  }
  cache = map;
  return map;
}

function persistFingerprints(): void {
  if (!cache) return;
  const data: PersistedFingerprints = { groups: {} };
  for (const [gk, g] of cache) {
    data.groups[gk] = [...g.values()]; // Map 插入序 = 最旧在前，天然承载淘汰序
  }
  // 原子写：先写临时文件再 rename，避免崩溃时文件损坏
  const tmp = fingerprintPath() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, fingerprintPath());
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
  }
}

export interface FingerprintCheckInput {
  platform: string;
  accountId?: string;
  url: string;
  sourceKind: ShotSourceKind;
  /** 注入当前时间（单测 24h/段数判定确定性；生产缺省 Date.now()） */
  now?: number;
}

/**
 * 消费判定：该账号+平台下此内容键（归一化 URL + sourceKind）是否允许截图。
 * captureShot 入队前调用——命中拦截即不出图不入队（省截图动作）。
 */
export function fingerprintAllows(input: FingerprintCheckInput): boolean {
  if (!isFingerprintKind(input.sourceKind)) return true; // feed/search 入口页不拦
  const g = loadFingerprints().get(groupKey(input.platform, input.accountId));
  if (!g) return true;
  const e = g.get(fpKey(normalizeContentKey(input.url), input.sourceKind));
  if (!e) return true;
  if (input.sourceKind === 'detail') {
    // 24h 内已截 → 跳过；过期（或时间畸形不可解析）视为内容可能更新，允许重截
    const last = Date.parse(e.lastShotAt);
    return !Number.isFinite(last) || (input.now ?? Date.now()) - last > DETAIL_FRESH_TTL_MS;
  }
  // comment：段数上限（无时间豁免——次日重跑同一内容仍拦，防评论区滚动反复）
  return e.shotCount < MAX_COMMENT_SHOTS_PER_CONTENT;
}

export interface FingerprintRecordInput {
  platform: string;
  accountId?: string;
  url: string;
  sourceKind: ShotSourceKind;
  runId: string;
  /** 注入当前时间（单测确定性；生产缺省 Date.now()） */
  now?: number;
}

/**
 * 登记：截图成功入队后调用（shot-queue.captureShot 接线）。已存在的键刷新
 * lastShotAt、shotCount 累计 +1 并移尾（LRU：最近截的最不易被淘汰），同步落盘。
 */
export function fingerprintRecord(input: FingerprintRecordInput): void {
  if (!isFingerprintKind(input.sourceKind)) return; // feed/search 不记
  const map = loadFingerprints();
  const gk = groupKey(input.platform, input.accountId);
  const g = map.get(gk) ?? new Map<string, ShotFingerprintEntry>();
  const contentId = normalizeContentKey(input.url);
  const key = fpKey(contentId, input.sourceKind);
  const entry: ShotFingerprintEntry = {
    contentId,
    sourceKind: input.sourceKind,
    lastShotAt: new Date(input.now ?? Date.now()).toISOString(),
    shotCount: (g.get(key)?.shotCount ?? 0) + 1,
    runId: input.runId,
  };
  g.delete(key);
  g.set(key, entry);
  // 容量护栏：超限淘汰最旧（Map 迭代序 = 插入序，首项即最旧）
  while (g.size > MAX_FINGERPRINT_ENTRIES) {
    const oldest = g.keys().next().value;
    if (oldest === undefined) break;
    g.delete(oldest);
  }
  map.set(gk, g);
  persistFingerprints();
}

/** 重读盘（丢弃内存缓存；恢复消费语义：崩溃/次日重跑后指纹仍生效的验证入口） */
export function fingerprintReload(): void {
  cache = null;
  loadFingerprints();
}
