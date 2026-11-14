/**
 * V3 浏览日志写入器（WP-03 T-03-056..060）。
 *
 * 引擎/管线各阶段经此写日志（写入点总图见 doc6 9.2 数据字典注释）：
 *   session-start/end、site-enter、page-loaded、browsed、summarized、
 *   login-wall、rerouted、cooldown、skipped-budget、empty-page、lead-found。
 *
 * 铁律：日志失败绝不阻塞浏览（T-03-045，全部 try/catch 吞掉打 warn）。
 * 节流：同 URL 5s 内重复 page-loaded 去重（T-03-046）。
 * 脱敏：手机号/邮箱打码（T-03-034，可关）。
 */
import type { B2bBrowseActionRow, B2bBrowseLogRow } from './sqlite';
import {
  getDb,
  b2bBlogInsert,
  b2bBlogInsertBatch,
  b2bBlogList,
  b2bBlogGet,
  b2bBlogPurge,
  b2bBlogStats,
  b2bBlogSetFeedback,
  b2bDigestInsert,
  b2bDigestGet,
  b2bDigestSetSummary,
  b2bSessionInsert,
  b2bSessionGet,
  b2bSessionList,
  b2bSessionSetStatus,
  b2bSessionUpdateRuntime,
  type B2bBlogQueryRow,
  type B2bDigestRow,
  type B2bSessionRow,
} from './sqlite';

/**
 * digest 构建规则版本（T-07-006，ADR-0017）：标题/正文块/实体/关键词抽取规则变更时递增，
 * 与 PROMPT_VER（WP-06 AI 摘要）共同构成 process_version，派生可追溯/可重算。
 */
export const DIGEST_RULE_VER = 'v3-digest-1';

const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/* ---------- 脱敏（T-03-034/035） ---------- */

const PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ID_CARD_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;

export function maskSensitive(text: string, enabled = true): string {
  if (!enabled || !text) return text;
  return text.replace(PHONE_RE, (m) => `${m.slice(0, 3)}****${m.slice(-4)}`)
    .replace(EMAIL_RE, (m) => `${m.split('@')[0].slice(0, 2)}***@${m.split('@')[1] ?? ''}`)
    .replace(ID_CARD_RE, (m) => `${m.slice(0, 4)}***********${m.slice(-4)}`);
}

/* ---------- 节流（T-03-046/047） ---------- */

const THROTTLE_MS = 5_000;
const lastPageLoaded = new Map<string, number>();

/** 测试专用：清空节流状态（跨用例隔离） */
export function __resetThrottleForTests(): void {
  lastPageLoaded.clear();
}

function shouldThrottlePageLoaded(sessionId: string, url: string, now = Date.now()): boolean {
  const key = `${sessionId}::${url}`;
  const last = lastPageLoaded.get(key);
  if (last !== undefined && now - last < THROTTLE_MS) return true;
  lastPageLoaded.set(key, now);
  // 防膨胀：超过 512 条清理最旧的一半（简单策略，量级足够）
  if (lastPageLoaded.size > 512) {
    const entries = [...lastPageLoaded.entries()].sort((a, b) => a[1] - b[1]);
    for (const [k] of entries.slice(0, 256)) lastPageLoaded.delete(k);
  }
  return false;
}

/* ---------- 核心写入 ---------- */

function writeLog(log: Omit<B2bBrowseLogRow, 'id' | 'visitedAt'> & { id?: string; visitedAt?: string }): string {
  const id = log.id ?? uid('bl');
  try {
    b2bBlogInsert({
      ...log,
      id,
      visitedAt: log.visitedAt ?? new Date().toISOString(),
      title: maskSensitive(log.title ?? ''),
      url: maskSensitive(log.url ?? ''),
    });
  } catch (e) {
    console.warn('[browse-logger] 写入失败（不阻塞浏览）:', (e as Error).message);
  }
  return id;
}

/* ---------- 会话（T-03-017/027） ---------- */

export function logSessionStart(session: Omit<B2bSessionRow, 'startedAt' | 'status'> & { status?: B2bSessionRow['status'] }): B2bSessionRow | null {
  const row: B2bSessionRow = {
    ...session,
    status: session.status ?? 'running',
    startedAt: new Date().toISOString(),
  };
  try {
    b2bSessionInsert(row);
    writeLog({
      sessionId: row.id, siteId: '', url: '', title: '会话开始',
      action: 'session-start',
      reason: JSON.stringify({ budgets: row.budgets, siteQueue: row.siteQueue }),
    });
    return row;
  } catch (e) {
    console.warn('[browse-logger] 会话创建失败:', (e as Error).message);
    return null;
  }
}

export function logSessionEnd(sessionId: string, status: B2bSessionRow['status'], stats?: Record<string, number>): void {
  try {
    b2bSessionSetStatus(sessionId, status);
    writeLog({
      sessionId, siteId: '', url: '', title: `会话结束（${status}）`,
      action: 'session-end',
      reason: stats ? JSON.stringify(stats) : '',
    });
  } catch (e) {
    console.warn('[browse-logger] 会话收尾失败:', (e as Error).message);
  }
}

export function getSession(id: string): B2bSessionRow | undefined {
  return b2bSessionGet(id);
}

/** 仅改状态不写 session-end 日志（引擎暂停用） */
export function setSessionStatus(id: string, status: B2bSessionRow['status']): void {
  try { b2bSessionSetStatus(id, status); } catch (e) { console.warn('[browse-logger] 状态更新失败:', (e as Error).message); }
}

export function listSessions(limit?: number): B2bSessionRow[] {
  return b2bSessionList(limit);
}

export function updateSessionRuntime(id: string, patch: { currentSiteId?: string; stats?: Record<string, number>; siteQueue?: string[]; stageCursor?: string; runSeq?: number }): void {
  try { b2bSessionUpdateRuntime(id, patch); } catch (e) { console.warn('[browse-logger] 会话运行时更新失败:', (e as Error).message); }
}

/* ---------- 站点/页面动作（T-03-018..026） ---------- */

export function logSiteEnter(sessionId: string, siteId: string, url: string, note?: string): void {
  writeLog({ sessionId, siteId, url, title: '进入站点', action: 'site-enter', reason: note });
}

export function logPageLoaded(sessionId: string, siteId: string, url: string, title: string, referrerUrl?: string): string | null {
  if (shouldThrottlePageLoaded(sessionId, url)) return null;
  return writeLog({ sessionId, siteId, url, title, action: 'page-loaded', referrerUrl });
}

export function logBrowsed(sessionId: string, siteId: string, url: string, dwellMs: number, scrollDepth: number, logId?: string): void {
  try {
    if (logId) {
      // 补充已有 page-loaded 行的拟人指标（避免重复行）
      getDb()
        .prepare('UPDATE b2b_browse_logs SET dwell_ms = ?, scroll_depth = ? WHERE id = ?')
        .run(Math.round(dwellMs), Math.max(0, Math.min(1, scrollDepth)), logId);
      return;
    }
  } catch { /* 走兜底 */ }
  writeLog({ sessionId, siteId, url, title: '', action: 'browsed', dwellMs, scrollDepth });
}

export function logSummarized(sessionId: string, siteId: string, url: string, digestId: string, relevance: B2bBrowseLogRow['relevance'], relevanceScore: number): void {
  writeLog({ sessionId, siteId, url, title: '', action: 'summarized', digestId, relevance, relevanceScore });
}

export function logLoginWall(sessionId: string, siteId: string, url: string, loginState: B2bBrowseLogRow['loginState'], nextAction: string): void {
  writeLog({ sessionId, siteId, url, title: '登录墙命中', action: 'login-wall', loginState, reason: nextAction });
}

export function logRerouted(sessionId: string, siteId: string, fromUrl: string, toUrl: string, reason: string): void {
  writeLog({ sessionId, siteId, url: toUrl, title: '换页/换站路由', action: 'rerouted', referrerUrl: fromUrl, reason });
}

export function logCooldown(sessionId: string, siteId: string, url: string, reason: string): void {
  writeLog({ sessionId, siteId, url, title: '风控冷却', action: 'cooldown', reason });
}

export function logSkippedBudget(sessionId: string, siteId: string, url: string, reason: string): void {
  writeLog({ sessionId, siteId, url, title: '预算跳过', action: 'skipped-budget', reason });
}

export function logEmptyPage(sessionId: string, siteId: string, url: string, reason?: string): void {
  writeLog({ sessionId, siteId, url, title: '空页面', action: 'empty-page', reason });
}

export function logLeadFound(sessionId: string, siteId: string, url: string, leadCount: number): void {
  writeLog({ sessionId, siteId, url, title: '', action: 'lead-found', leadCount });
}

/* ---------- digest（T-03-030/031） ---------- */

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function urlHash(url: string): string {
  return fnv1a(url.split('#')[0]);
}

/** digest 写入（含脱敏）；返回 digestId */
export function saveDigest(input: {
  url: string; title: string; headings?: string[]; blocks?: string[];
  entities?: Record<string, string[]>; keywordsHit?: string[]; relevancePre?: number;
}): string {
  const id = uid('dg');
  try {
    const row: B2bDigestRow = {
      id,
      url: input.url,
      urlHash: urlHash(input.url),
      title: input.title ?? '',
      headings: input.headings ?? [],
      blocks: (input.blocks ?? []).map((b) => maskSensitive(b)),
      entities: input.entities ?? {},
      keywordsHit: input.keywordsHit ?? [],
      relevancePre: input.relevancePre ?? 0,
      processVersion: { ruleVer: DIGEST_RULE_VER },
      createdAt: new Date().toISOString(),
    };
    b2bDigestInsert(row);
  } catch (e) {
    console.warn('[browse-logger] digest 写入失败:', (e as Error).message);
  }
  return id;
}

export function getDigest(id: string): B2bDigestRow | undefined {
  return b2bDigestGet(id);
}

/** WP-06：AI 摘要挂载（AiPageSummary JSON 1:1，含处理版本 T-07-006/ADR-0017） */
export function attachSummary(
  digestId: string,
  summary: Record<string, unknown>,
  meta?: { model?: string; promptVer?: string }
): void {
  try { b2bDigestSetSummary(digestId, summary, meta); } catch (e) { console.warn('[browse-logger] 摘要挂载失败:', (e as Error).message); }
}

/* ---------- 查询/清理（T-03-009..013/038..040） ---------- */

export function queryLogs(query: B2bBlogQueryRow = {}): { items: B2bBrowseLogRow[]; total: number } {
  return b2bBlogList(query);
}

export function getLogDetail(id: string): { log: B2bBrowseLogRow; digest: B2bDigestRow | null } | null {
  const log = b2bBlogGet(id);
  if (!log) return null;
  const digest = log.digestId ? b2bDigestGet(log.digestId) ?? null : null;
  return { log, digest };
}

export function purgeOldLogs(retentionDays: number): number {
  if (!Number.isFinite(retentionDays) || retentionDays < 1) return 0;
  return b2bBlogPurge(Math.floor(retentionDays));
}

export function logStats(siteId?: string): { actionCounts: Record<string, number>; total: number } {
  return b2bBlogStats(siteId);
}

export function setLogFeedback(id: string, feedback: 'up' | 'down' | null): void {
  b2bBlogSetFeedback(id, feedback);
}

/** 批量导入（测试/迁移用） */
export function insertLogsRaw(logs: B2bBrowseLogRow[]): void {
  b2bBlogInsertBatch(logs);
}
