/**
 * 断点记忆 content-cursor（T-AC-004 · ADR-0024）
 *
 * 职责：巡航导航层的「已浏览内容单元」记忆——已浏览过的详情页不再进入
 * 下钻队列（省浏览动作），解决重启/次日重跑重复浏览反复截图（P1 断点粒度粗）。
 * 只加导航层过滤：不改节奏/截图/判定（采集铁律不破）。
 *
 * 分工边界：T-AC-005 截图指纹去重解决「进了队列也不重截」，两者同源内容键
 * （platform + contentId 归一化 URL）。与 b2b check_point（FR-F4）合流语义：
 * b2b 引擎独立存储不动，本模块恢复语义对齐——跨批次重跑先消费 cursor 增量推进。
 *
 * 持久化：userData/mining-cursor.json（独立文件——run-state.json 在 finishRun
 * 被整文件删除，是批次级现场，cursor 是跨批次长期记忆不能共存）。
 * 写入时机 = 每个详情页处理完即写（优雅收尾与崩溃都最多丢一条在途记录）；
 * 原子写（tmp + rename）；读盘懒加载容错（旧版本无此文件从空开始，天然兼容）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { ContentCursorEntry } from './types';

/** 单组（账号|platform）容量护栏：超限按 lastCapturedAt 淘汰最旧 */
export const MAX_CURSOR_ENTRIES = 5000;

/**
 * URL 归一化为内容键：取 origin+pathname，去 query/fragment/尾部斜杠——
 * ?xsec_token / ?from 等参数与追踪尾巴不参与键，同内容异参数归一。
 * 解析失败回退去 fragment 原串（非标准 URL 不丢弃，退化降级）。
 */
export function normalizeContentKey(url: string): string {
  const noHash = url.split('#')[0];
  try {
    const u = new URL(noHash);
    const p = u.pathname.replace(/\/+$/, '');
    return `${u.origin}${p}`;
  } catch {
    return noHash.replace(/\/+$/, '');
  }
}

/** 组键：账号+platform 二维（同账号同平台互为重复浏览面；公域巡逻记 'public'） */
function groupKey(platform: string, accountId?: string): string {
  return `${accountId || 'public'}|${platform}`;
}

/** 游标文件：{ groups: { [组键]: [entry 按插入序（最旧在前）] } } */
interface PersistedCursor {
  groups: Record<string, ContentCursorEntry[]>;
}

let cache: Map<string, Map<string, ContentCursorEntry>> | null = null;

function cursorPath(): string {
  return path.join(app.getPath('userData'), 'mining-cursor.json');
}

function loadCursor(): Map<string, Map<string, ContentCursorEntry>> {
  if (cache) return cache;
  const map = new Map<string, Map<string, ContentCursorEntry>>();
  try {
    const raw = JSON.parse(fs.readFileSync(cursorPath(), 'utf-8')) as Partial<PersistedCursor>;
    const groups = raw.groups && typeof raw.groups === 'object' ? raw.groups : {};
    for (const [gk, entries] of Object.entries(groups)) {
      if (!Array.isArray(entries)) continue;
      const g = new Map<string, ContentCursorEntry>();
      for (const e of entries) {
        // 字段缺失/畸形的条目跳过（容错升级：缺 commentCursor 视为 null 占位）
        if (!e || typeof e.contentId !== 'string' || !e.contentId) continue;
        g.set(e.contentId, {
          contentId: e.contentId,
          lastCapturedAt: typeof e.lastCapturedAt === 'string' ? e.lastCapturedAt : '',
          runId: typeof e.runId === 'string' ? e.runId : '',
          commentCursor: typeof e.commentCursor === 'string' ? e.commentCursor : null,
        });
      }
      if (g.size > 0) map.set(gk, g);
    }
  } catch {
    // 文件不存在/损坏：从空游标开始
  }
  cache = map;
  return map;
}

function persistCursor(): void {
  if (!cache) return;
  const data: PersistedCursor = { groups: {} };
  for (const [gk, g] of cache) {
    data.groups[gk] = [...g.values()]; // Map 插入序 = 最旧在前，天然承载淘汰序
  }
  // 原子写：先写临时文件再 rename，避免崩溃时文件损坏
  const tmp = cursorPath() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, cursorPath());
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
  }
}

/** 消费判定：该账号+平台下此 URL 对应的内容单元是否已浏览过（下钻入队前调用） */
export function cursorHas(platform: string, accountId: string | undefined, url: string): boolean {
  const g = loadCursor().get(groupKey(platform, accountId));
  if (!g) return false;
  return g.has(normalizeContentKey(url));
}

/**
 * 记录：详情页完整浏览后调用（写入时机 = 每个详情页处理完，崩溃最多丢一条）。
 * 已存在的键刷新 lastCapturedAt 并移尾（LRU：最近浏览的最不易被淘汰），同步落盘。
 */
export function cursorMarkCaptured(input: {
  platform: string;
  accountId?: string;
  url: string;
  runId: string;
  commentCursor?: string | null;
}): void {
  const map = loadCursor();
  const gk = groupKey(input.platform, input.accountId);
  const g = map.get(gk) ?? new Map<string, ContentCursorEntry>();
  const contentId = normalizeContentKey(input.url);
  const entry: ContentCursorEntry = {
    contentId,
    lastCapturedAt: new Date().toISOString(),
    runId: input.runId,
    commentCursor: input.commentCursor ?? null,
  };
  g.delete(contentId);
  g.set(contentId, entry);
  // 容量护栏：超限淘汰最旧（Map 迭代序 = 插入序，首项即最旧）
  while (g.size > MAX_CURSOR_ENTRIES) {
    const oldest = g.keys().next().value;
    if (oldest === undefined) break;
    g.delete(oldest);
  }
  map.set(gk, g);
  persistCursor();
}

/**
 * 显式重置（用户显式操作 API；Agent/UI 入口留 T-AC-007 接线）。
 * platform/accountId 可选过滤：都给清指定组；只给 platform 清该平台全部账号；
 * 无参全清。重置即落盘。
 */
export function cursorReset(filter?: { platform?: string; accountId?: string }): void {
  const map = loadCursor();
  if (!filter?.platform && !filter?.accountId) {
    map.clear();
  } else if (filter.platform && filter.accountId !== undefined) {
    map.delete(groupKey(filter.platform, filter.accountId));
  } else if (filter.platform) {
    const suffix = `|${filter.platform}`;
    for (const gk of [...map.keys()]) {
      if (gk.endsWith(suffix)) map.delete(gk);
    }
  } else {
    const prefix = `${filter.accountId || 'public'}|`;
    for (const gk of [...map.keys()]) {
      if (gk.startsWith(prefix)) map.delete(gk);
    }
  }
  persistCursor();
}

/** 重读盘（丢弃内存缓存；恢复消费语义：崩溃/次日重跑后 cursor 仍生效的验证入口） */
export function cursorReload(): void {
  cache = null;
  loadCursor();
}

/** 可观测：全部组条目总数（暂不进面板，T-AC-005 指纹表落库后一并透出） */
export function cursorSize(): number {
  let n = 0;
  for (const g of loadCursor().values()) n += g.size;
  return n;
}
