/**
 * SQLite 数据层 —— B2B 企业获客流水线（获客执行台 3.0）：
 * 画像 / 数据源 / 网站池 / 元数据 / 巡航会话 / 浏览日志 / 页面摘要 / 企业线索池
 */

import { getDb, safeParse } from './connection';

// ---------- B2B 企业获客流水线（获客执行台 3.0）：画像 / 数据源 / 企业线索 CRUD ----------

export interface B2bIcpRow {
  id: string;
  industry: string;
  productLine: string;
  keywords: string[];
  regions: string[];
  sizeHint: string;
  rawInput: string;
  createdAt: string;
}

interface B2bIcpDbRow {
  id: string;
  industry: string;
  product_line: string;
  keywords: string;
  regions: string;
  size_hint: string;
  raw_input: string;
  created_at: string;
}

function mapIcpRow(r: B2bIcpDbRow): B2bIcpRow {
  return {
    id: r.id,
    industry: r.industry,
    productLine: r.product_line,
    keywords: safeParse<string[]>(r.keywords, []),
    regions: safeParse<string[]>(r.regions, []),
    sizeHint: r.size_hint,
    rawInput: r.raw_input,
    createdAt: r.created_at,
  };
}

/** 取当前画像（单画像模型：仅保留最新一份） */
export function b2bIcpGet(): B2bIcpRow | null {
  const row = getDb().prepare('SELECT * FROM b2b_icp ORDER BY created_at DESC LIMIT 1').get() as
    | B2bIcpDbRow
    | undefined;
  return row ? mapIcpRow(row) : null;
}

/** 保存画像（单画像模型：整表替换为当前份） */
export function b2bIcpReplace(row: B2bIcpRow): B2bIcpRow {
  const d = getDb();
  const tx = d.transaction(() => {
    d.exec('DELETE FROM b2b_icp');
    d.prepare(
      `INSERT INTO b2b_icp (id, industry, product_line, keywords, regions, size_hint, raw_input, created_at)
       VALUES (@id, @industry, @productLine, @keywords, @regions, @sizeHint, @rawInput, @createdAt)`
    ).run({
      ...row,
      keywords: JSON.stringify(row.keywords),
      regions: JSON.stringify(row.regions),
    });
  });
  tx();
  return row;
}

export interface B2bSourceRow {
  id: string;
  name: string;
  type: 'bid' | 'recruit' | 'gongshang' | 'b2b' | 'media';
  url: string;
  listSelector: string;
  titleSelector: string;
  companySelector: string;
  regionSelector: string;
  enabled: boolean;
  createdAt: string;
}

interface B2bSourceDbRow {
  id: string;
  name: string;
  type: B2bSourceRow['type'];
  url: string;
  list_selector: string;
  title_selector: string;
  company_selector: string;
  region_selector: string;
  enabled: number;
  created_at: string;
}

function mapSourceRow(r: B2bSourceDbRow): B2bSourceRow {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    url: r.url,
    listSelector: r.list_selector,
    titleSelector: r.title_selector,
    companySelector: r.company_selector,
    regionSelector: r.region_selector,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  };
}

export function b2bSourceList(): B2bSourceRow[] {
  const rows = getDb().prepare('SELECT * FROM b2b_sources ORDER BY created_at ASC').all() as B2bSourceDbRow[];
  return rows.map(mapSourceRow);
}

export function b2bSourceUpsert(row: B2bSourceRow): B2bSourceRow {
  getDb().prepare(
    `INSERT INTO b2b_sources
       (id, name, type, url, list_selector, title_selector, company_selector, region_selector, enabled, created_at)
     VALUES
       (@id, @name, @type, @url, @listSelector, @titleSelector, @companySelector, @regionSelector, @enabled, @createdAt)
     ON CONFLICT(id) DO UPDATE SET
       name=@name, type=@type, url=@url, list_selector=@listSelector, title_selector=@titleSelector,
       company_selector=@companySelector, region_selector=@regionSelector, enabled=@enabled`
  ).run({ ...row, enabled: row.enabled ? 1 : 0 });
  return row;
}

export function b2bSourceRemove(id: string): void {
  getDb().prepare('DELETE FROM b2b_sources WHERE id = ?').run(id);
}

/* ---------- B2B V3 网站池（b2b_sites，T-02-005..011） ---------- */

export interface B2bSiteRow {
  id: string;
  name: string;
  homepage: string;
  type: B2bSourceRow['type'];
  loginPolicy: 'none' | 'optional' | 'required';
  publicPaths: Array<{ url: string; note?: string }>;
  notes: string;
  enabled: boolean;
  createdAt: string;
}

interface B2bSiteDbRow {
  id: string;
  name: string;
  homepage: string;
  type: B2bSiteRow['type'];
  login_policy: B2bSiteRow['loginPolicy'];
  public_paths: string;
  notes: string;
  enabled: number;
  created_at: string;
}

function mapSiteRow(r: B2bSiteDbRow): B2bSiteRow {
  return {
    id: r.id,
    name: r.name,
    homepage: r.homepage,
    type: r.type,
    loginPolicy: r.login_policy,
    publicPaths: safeParse(r.public_paths, []),
    notes: r.notes,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  };
}

/** 站点列表（启用优先，名称次序） */
export function b2bSiteList(): B2bSiteRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM b2b_sites ORDER BY enabled DESC, name ASC')
    .all() as B2bSiteDbRow[];
  return rows.map(mapSiteRow);
}

export function b2bSiteGetById(id: string): B2bSiteRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_sites WHERE id = ?').get(id) as B2bSiteDbRow | undefined;
  return row ? mapSiteRow(row) : undefined;
}

/** 按 homepage 精确查（ensureDefaults 幂等判据） */
export function b2bSiteGetByHomepage(homepage: string): B2bSiteRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_sites WHERE homepage = ?')
    .get(homepage) as B2bSiteDbRow | undefined;
  return row ? mapSiteRow(row) : undefined;
}

export function b2bSiteUpsert(row: B2bSiteRow): B2bSiteRow {
  getDb()
    .prepare(
      `INSERT INTO b2b_sites
         (id, name, homepage, type, login_policy, public_paths, notes, enabled, created_at)
       VALUES
         (@id, @name, @homepage, @type, @loginPolicy, @publicPaths, @notes, @enabled, @createdAt)
       ON CONFLICT(id) DO UPDATE SET
         name=@name, homepage=@homepage, type=@type, login_policy=@loginPolicy,
         public_paths=@publicPaths, notes=@notes, enabled=@enabled`
    )
    .run({
      ...row,
      publicPaths: JSON.stringify(row.publicPaths),
      enabled: row.enabled ? 1 : 0,
    });
  return row;
}

/** 硬删决策（T-02-008）：站点无下游引用（日志引用 siteId 仅作展示关联，保留历史合理），直接 DELETE */
export function b2bSiteRemove(id: string): void {
  getDb().prepare('DELETE FROM b2b_sites WHERE id = ?').run(id);
}

export function b2bSiteSetEnabled(id: string, enabled: boolean): B2bSiteRow | undefined {
  getDb()
    .prepare('UPDATE b2b_sites SET enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, id);
  return b2bSiteGetById(id);
}

/** b2b_meta 读写（迁移哨兵/默认站点删除记录等内部状态） */
export function b2bMetaGet(key: string): string | undefined {
  const row = getDb().prepare('SELECT value FROM b2b_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function b2bMetaSet(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO b2b_meta (key, value) VALUES (?, ?)').run(key, value);
}

/* ---------- B2B V3 浏览日志（b2b_browse_logs / sessions / digests，T-03-004..013） ---------- */

export type B2bBrowseActionRow =
  | 'session-start' | 'session-end' | 'site-enter' | 'page-loaded' | 'browsed' | 'summarized'
  | 'login-wall' | 'rerouted' | 'cooldown' | 'skipped-budget' | 'empty-page' | 'lead-found';

export interface B2bBrowseLogRow {
  id: string;
  sessionId: string;
  siteId: string;
  url: string;
  title: string;
  visitedAt: string;
  dwellMs?: number;
  scrollDepth?: number;
  action: B2bBrowseActionRow;
  loginState?: 'logged-in' | 'logged-out' | 'unknown' | 'cooldown';
  digestId?: string;
  summaryId?: string;
  relevance?: 'relevant' | 'partial' | 'noise';
  relevanceScore?: number;
  extractCount?: number;
  leadCount?: number;
  referrerUrl?: string;
  reason?: string;
  feedback?: 'up' | 'down';
}

interface B2bBrowseLogDbRow {
  id: string; session_id: string; site_id: string; url: string; title: string; visited_at: string;
  dwell_ms: number | null; scroll_depth: number | null; action: B2bBrowseLogRow['action'];
  login_state: B2bBrowseLogRow['loginState'] | null; digest_id: string | null; summary_id: string | null;
  relevance: B2bBrowseLogRow['relevance'] | null; relevance_score: number | null;
  extract_count: number | null; lead_count: number | null; referrer_url: string | null;
  reason: string | null; feedback: B2bBrowseLogRow['feedback'] | null;
}

function mapBrowseLogRow(r: B2bBrowseLogDbRow): B2bBrowseLogRow {
  return {
    id: r.id, sessionId: r.session_id, siteId: r.site_id, url: r.url, title: r.title,
    visitedAt: r.visited_at, dwellMs: r.dwell_ms ?? undefined, scrollDepth: r.scroll_depth ?? undefined,
    action: r.action, loginState: r.login_state ?? undefined, digestId: r.digest_id ?? undefined,
    summaryId: r.summary_id ?? undefined, relevance: r.relevance ?? undefined,
    relevanceScore: r.relevance_score ?? undefined, extractCount: r.extract_count ?? undefined,
    leadCount: r.lead_count ?? undefined, referrerUrl: r.referrer_url ?? undefined,
    reason: r.reason ?? undefined, feedback: r.feedback ?? undefined,
  };
}

const LOG_INSERT = `
  INSERT INTO b2b_browse_logs
    (id, session_id, site_id, url, title, visited_at, dwell_ms, scroll_depth, action,
     login_state, digest_id, summary_id, relevance, relevance_score, extract_count, lead_count,
     referrer_url, reason, feedback)
  VALUES
    (@id, @sessionId, @siteId, @url, @title, @visitedAt, @dwellMs, @scrollDepth, @action,
     @loginState, @digestId, @summaryId, @relevance, @relevanceScore, @extractCount, @leadCount,
     @referrerUrl, @reason, @feedback)`;

function logParams(l: B2bBrowseLogRow) {
  return {
    id: l.id, sessionId: l.sessionId, siteId: l.siteId ?? '', url: l.url, title: l.title ?? '',
    visitedAt: l.visitedAt, dwellMs: l.dwellMs ?? null, scrollDepth: l.scrollDepth ?? null,
    action: l.action, loginState: l.loginState ?? null, digestId: l.digestId ?? null,
    summaryId: l.summaryId ?? null, relevance: l.relevance ?? null,
    relevanceScore: l.relevanceScore ?? null, extractCount: l.extractCount ?? null,
    leadCount: l.leadCount ?? null, referrerUrl: l.referrerUrl ?? null,
    reason: l.reason ?? '', feedback: l.feedback ?? null,
  };
}

export function b2bBlogInsert(log: B2bBrowseLogRow): void {
  getDb().prepare(LOG_INSERT).run(logParams(log));
}

export function b2bBlogInsertBatch(logs: B2bBrowseLogRow[]): void {
  if (logs.length === 0) return;
  const d = getDb();
  const stmt = d.prepare(LOG_INSERT);
  const tx = d.transaction((items: B2bBrowseLogRow[]) => {
    for (const l of items) stmt.run(logParams(l));
  });
  tx(logs);
}

export interface B2bBlogQueryRow {
  sessionId?: string;
  siteId?: string;
  action?: B2bBrowseActionRow;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

/** 日志查询（T-03-006..009：分页 + session/site/action/日期组合过滤，时间倒序） */
export function b2bBlogList(query: B2bBlogQueryRow = {}): { items: B2bBrowseLogRow[]; total: number } {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.sessionId) { clauses.push('session_id = @sessionId'); params.sessionId = query.sessionId; }
  if (query.siteId) { clauses.push('site_id = @siteId'); params.siteId = query.siteId; }
  if (query.action) { clauses.push('action = @action'); params.action = query.action; }
  if (query.dateFrom) { clauses.push('visited_at >= @dateFrom'); params.dateFrom = query.dateFrom; }
  if (query.dateTo) { clauses.push('visited_at <= @dateTo'); params.dateTo = query.dateTo; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const d = getDb();
  const total = (d.prepare(`SELECT COUNT(*) AS c FROM b2b_browse_logs ${where}`).get(params) as { c: number }).c;
  const limit = Math.min(Math.max(1, query.limit ?? 50), 500);
  const offset = Math.max(0, query.offset ?? 0);
  const rows = d
    .prepare(`SELECT * FROM b2b_browse_logs ${where} ORDER BY visited_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`)
    .all(params) as B2bBrowseLogDbRow[];
  return { items: rows.map(mapBrowseLogRow), total };
}

export function b2bBlogGet(id: string): B2bBrowseLogRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_browse_logs WHERE id = ?').get(id) as
    | B2bBrowseLogDbRow
    | undefined;
  return row ? mapBrowseLogRow(row) : undefined;
}

/** 留存清理（T-03-011）：删除 visited_at 早于 N 天前的日志；返回删除行数 */
export function b2bBlogPurge(retentionDays: number): number {
  const cutoff = new Date(Date.now() - retentionDays * 864e5).toISOString();
  return getDb().prepare('DELETE FROM b2b_browse_logs WHERE visited_at < ?').run(cutoff).changes;
}

/** 统计（T-03-012/013）：action 分布 + 总数；可选按站过滤 */
export function b2bBlogStats(siteId?: string): { actionCounts: Record<string, number>; total: number } {
  const d = getDb();
  const where = siteId ? 'WHERE site_id = ?' : '';
  const rows = d
    .prepare(`SELECT action, COUNT(*) AS c FROM b2b_browse_logs ${where} GROUP BY action`)
    .all(...(siteId ? [siteId] : [])) as Array<{ action: string; c: number }>;
  const actionCounts: Record<string, number> = {};
  let total = 0;
  for (const r of rows) { actionCounts[r.action] = r.c; total += r.c; }
  return { actionCounts, total };
}

/** 用户反馈（T-07-010 预埋列）：up=相关 down=不相关 */
export function b2bBlogSetFeedback(id: string, feedback: 'up' | 'down' | null): void {
  getDb().prepare('UPDATE b2b_browse_logs SET feedback = ? WHERE id = ?').run(feedback, id);
}

/* ---------- V3 巡航会话 CRUD（T-03-014/015） ---------- */

export interface B2bSessionRow {
  id: string;
  /** interrupted：异常退出残留（T-F4-003）——保留恢复对象，恢复决策后按核对算法续跑 */
  status: 'running' | 'paused' | 'interrupted' | 'stopped' | 'finished' | 'failed';
  budgets: Record<string, unknown>;
  siteQueue: string[];
  currentSiteId?: string;
  startedAt: string;
  endedAt?: string;
  stats?: Record<string, number>;
  /** 当前阶段游标（T-F4-002 检查点骨架列） */
  stageCursor?: string | null;
  /** 第几次运行（崩溃次数可观测） */
  runSeq?: number;
}

interface B2bSessionDbRow {
  id: string; status: B2bSessionRow['status']; budgets: string; site_queue: string;
  current_site_id: string | null; started_at: string; ended_at: string | null; stats: string;
  stage_cursor: string | null; run_seq: number;
}

function mapSessionRow(r: B2bSessionDbRow): B2bSessionRow {
  return {
    id: r.id, status: r.status,
    budgets: safeParse<Record<string, unknown>>(r.budgets, {}),
    siteQueue: safeParse<string[]>(r.site_queue, []),
    currentSiteId: r.current_site_id ?? undefined,
    startedAt: r.started_at, endedAt: r.ended_at ?? undefined,
    stats: safeParse<Record<string, number>>(r.stats, {}),
    stageCursor: r.stage_cursor ?? null,
    runSeq: r.run_seq ?? 0,
  };
}

export function b2bSessionInsert(row: B2bSessionRow): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, current_site_id, started_at, ended_at, stats)
       VALUES (@id, @status, @budgets, @siteQueue, @currentSiteId, @startedAt, @endedAt, @stats)`
    )
    .run({
      ...row,
      budgets: JSON.stringify(row.budgets ?? {}),
      siteQueue: JSON.stringify(row.siteQueue ?? []),
      currentSiteId: row.currentSiteId ?? null,
      endedAt: row.endedAt ?? null,
      stats: JSON.stringify(row.stats ?? {}),
    });
}

export function b2bSessionGet(id: string): B2bSessionRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_browse_sessions WHERE id = ?').get(id) as
    | B2bSessionDbRow
    | undefined;
  return row ? mapSessionRow(row) : undefined;
}

export function b2bSessionList(limit = 20): B2bSessionRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM b2b_browse_sessions ORDER BY started_at DESC LIMIT ?')
    .all(limit) as B2bSessionDbRow[];
  return rows.map(mapSessionRow);
}

/** 会话状态流转（T-03-052：running→paused→running→finished/stopped/failed） */
export function b2bSessionSetStatus(id: string, status: B2bSessionRow['status']): void {
  getDb()
    .prepare('UPDATE b2b_browse_sessions SET status = ?, ended_at = ? WHERE id = ?')
    .run(status, status === 'running' || status === 'paused' ? null : new Date().toISOString(), id);
}

export function b2bSessionUpdateRuntime(id: string, patch: { currentSiteId?: string; stats?: Record<string, number>; siteQueue?: string[]; stageCursor?: string; runSeq?: number }): void {
  const sets: string[] = [];
  const params: Record<string, unknown> = { id };
  if (patch.currentSiteId !== undefined) { sets.push('current_site_id = @currentSiteId'); params.currentSiteId = patch.currentSiteId; }
  if (patch.stats !== undefined) { sets.push('stats = @stats'); params.stats = JSON.stringify(patch.stats); }
  if (patch.siteQueue !== undefined) { sets.push('site_queue = @siteQueue'); params.siteQueue = JSON.stringify(patch.siteQueue); }
  if (patch.stageCursor !== undefined) { sets.push('stage_cursor = @stageCursor'); params.stageCursor = patch.stageCursor; }
  if (patch.runSeq !== undefined) { sets.push('run_seq = @runSeq'); params.runSeq = patch.runSeq; }
  if (sets.length === 0) return;
  getDb().prepare(`UPDATE b2b_browse_sessions SET ${sets.join(', ')} WHERE id = @id`).run(params);
}

/* ---------- FR-F4 页级检查点 CRUD（T-F4-002，ADR-0011） ---------- */

export type B2bCkptStage =
  | 'keyword-search' | 'result-page' | 'detail-page' | 'digest-saved' | 'leads-ingested';
export type B2bCkptStatus = 'done' | 'incomplete' | 'failed';

export interface B2bCkptRow {
  id: string;
  sessionId: string;
  siteId: string;
  stage: B2bCkptStage;
  url: string;
  urlHash: string;
  payload: Record<string, unknown>;
  status: B2bCkptStatus;
  attempts: number;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

interface B2bCkptDbRow {
  id: string; session_id: string; site_id: string; stage: string; url: string; url_hash: string;
  payload: string; status: string; attempts: number; last_error: string;
  created_at: string; updated_at: string;
}

function mapCkptRow(r: B2bCkptDbRow): B2bCkptRow {
  let payload: Record<string, unknown> = {};
  try { payload = r.payload ? JSON.parse(r.payload) as Record<string, unknown> : {}; } catch { /* 畸形置空 */ }
  return {
    id: r.id, sessionId: r.session_id, siteId: r.site_id,
    stage: r.stage as B2bCkptStage, url: r.url, urlHash: r.url_hash,
    payload, status: r.status as B2bCkptStatus, attempts: r.attempts, lastError: r.last_error,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

const ckptUid = () =>
  `ck_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** 阶段节点 UPSERT：唯一键 (session_id, stage, url_hash)，重跑同节点覆盖不追加 */
export function b2bCkptUpsert(row: {
  sessionId: string; siteId?: string; stage: B2bCkptStage; url: string;
  payload?: Record<string, unknown>; status: B2bCkptStatus;
  lastError?: string; bumpAttempts?: boolean;
}): void {
  const now = new Date().toISOString();
  // url_hash 与 b2b_page_digests 同源（fnv1a 去 hash 后），核对幂等用
  let urlHash = '';
  try {
    let h = 0x811c9dc5;
    const key = row.url.split('#')[0];
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    urlHash = (h >>> 0).toString(16).padStart(8, '0');
  } catch { /* url 异常时 hash 置空 */ }
  getDb()
    .prepare(
      `INSERT INTO b2b_cruise_checkpoints
         (id, session_id, site_id, stage, url, url_hash, payload, status, attempts, last_error, created_at, updated_at)
       VALUES
         (@id, @sessionId, @siteId, @stage, @url, @urlHash, @payload, @status, @attempts, @lastError, @now, @now)
       ON CONFLICT(session_id, stage, url_hash) DO UPDATE SET
         site_id = excluded.site_id,
         url = excluded.url,
         payload = excluded.payload,
         status = excluded.status,
         attempts = attempts + excluded.attempts,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    )
    .run({
      id: ckptUid(),
      sessionId: row.sessionId,
      siteId: row.siteId ?? '',
      stage: row.stage,
      url: row.url,
      urlHash,
      payload: JSON.stringify(row.payload ?? {}),
      status: row.status,
      attempts: row.bumpAttempts ? 1 : 0,
      lastError: row.lastError ?? '',
      now,
    });
}

/** 按会话查全部节点（阶段四态查询入口：done/incomplete/failed + 无行 = 待执行） */
export function b2bCkptListBySession(sessionId: string): B2bCkptRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM b2b_cruise_checkpoints WHERE session_id = ? ORDER BY updated_at ASC')
    .all(sessionId) as B2bCkptDbRow[];
  return rows.map(mapCkptRow);
}

/** 节点状态置位（恢复决策 restart-incomplete / terminate 用） */
export function b2bCkptSetStatus(sessionId: string, statuses: B2bCkptStatus[], to: B2bCkptStatus): number {
  const placeholders = statuses.map(() => '?').join(', ');
  const r = getDb()
    .prepare(
      `UPDATE b2b_cruise_checkpoints SET status = ?, updated_at = ?
       WHERE session_id = ? AND status IN (${placeholders})`
    )
    .run(to, new Date().toISOString(), sessionId, ...statuses);
  return r.changes;
}

/** 未完成节点置回待执行（恢复决策 restart-incomplete，T-F4-005 ADR-0014）：
 *  从检查点抹掉意向行 → 恢复核对（reconcile）视其为「未发生过」→ 重新进入时重读。
 *  digest 可能重复生成（消费侧按 url_hash 取行不受影响）、线索按公司幂等不重复。 */
export function b2bCkptRemoveIncomplete(sessionId: string): number {
  const r = getDb()
    .prepare(`DELETE FROM b2b_cruise_checkpoints WHERE session_id = ? AND status IN ('incomplete', 'failed')`)
    .run(sessionId);
  return r.changes;
}

/* ---------- V3 页面摘要 CRUD（T-03-029..031/032/033） ---------- */

export interface B2bDigestRow {
  id: string;
  url: string;
  urlHash: string;
  title: string;
  headings: string[];
  blocks: string[];
  entities: Record<string, string[]>;
  keywordsHit: string[];
  relevancePre: number;
  /** AiPageSummary JSON（1:1 挂载，WP-06 写入） */
  summary?: Record<string, unknown>;
  /** 处理版本（T-07-006，ADR-0017）：{model, promptVer, ruleVer}——派生可追溯/可重算 */
  processVersion?: DigestProcessVersion;
  createdAt: string;
}

export interface DigestProcessVersion {
  /** 生成摘要的模型名（AI 摘要挂载时记录） */
  model?: string;
  /** 摘要提示词版本（PROMPT_VER） */
  promptVer?: string;
  /** digest 构建规则版本（WP-05 关键词/实体抽取规则） */
  ruleVer?: string;
}

interface B2bDigestDbRow {
  id: string; url: string; url_hash: string; title: string; headings: string; blocks: string;
  entities: string; keywords_hit: string; relevance_pre: number; summary_json: string | null;
  process_version: string | null; created_at: string;
}

function mapDigestRow(r: B2bDigestDbRow): B2bDigestRow {
  return {
    id: r.id, url: r.url, urlHash: r.url_hash, title: r.title,
    headings: safeParse<string[]>(r.headings, []), blocks: safeParse<string[]>(r.blocks, []),
    entities: safeParse<Record<string, string[]>>(r.entities, {}),
    keywordsHit: safeParse<string[]>(r.keywords_hit, []),
    relevancePre: r.relevance_pre,
    summary: r.summary_json ? safeParse<Record<string, unknown>>(r.summary_json, {}) : undefined,
    processVersion: r.process_version ? safeParse<DigestProcessVersion>(r.process_version, {}) : undefined,
    createdAt: r.created_at,
  };
}

export function b2bDigestInsert(row: B2bDigestRow): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_page_digests
         (id, url, url_hash, title, headings, blocks, entities, keywords_hit, relevance_pre, summary_json, process_version, created_at)
       VALUES
         (@id, @url, @urlHash, @title, @headings, @blocks, @entities, @keywordsHit, @relevancePre, @summaryJson, @processVersion, @createdAt)`
    )
    .run({
      ...row,
      headings: JSON.stringify(row.headings ?? []),
      blocks: JSON.stringify(row.blocks ?? []),
      entities: JSON.stringify(row.entities ?? {}),
      keywordsHit: JSON.stringify(row.keywordsHit ?? []),
      summaryJson: row.summary ? JSON.stringify(row.summary) : null,
      processVersion: row.processVersion ? JSON.stringify(row.processVersion) : null,
    });
}

export function b2bDigestGet(id: string): B2bDigestRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_page_digests WHERE id = ?').get(id) as
    | B2bDigestDbRow
    | undefined;
  return row ? mapDigestRow(row) : undefined;
}

/** URL hash 查摘要（T-06-013 缓存复用判据） */
export function b2bDigestGetByUrlHash(urlHash: string): B2bDigestRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_page_digests WHERE url_hash = ? ORDER BY created_at DESC LIMIT 1')
    .get(urlHash) as B2bDigestDbRow | undefined;
  return row ? mapDigestRow(row) : undefined;
}

/** 摘要挂载（含处理版本，T-07-006/ADR-0017）：同 id UPSERT，不新建行；meta 合并进既有 process_version（保留 ruleVer） */
export function b2bDigestSetSummary(
  id: string,
  summary: Record<string, unknown>,
  meta?: DigestProcessVersion
): void {
  const d = getDb();
  let processVersion: string | null = null;
  if (meta) {
    const row = d.prepare('SELECT process_version FROM b2b_page_digests WHERE id = ?').get(id) as
      | { process_version: string | null }
      | undefined;
    const merged = {
      ...(row?.process_version ? safeParse<DigestProcessVersion>(row.process_version, {}) : {}),
      ...meta,
    };
    processVersion = JSON.stringify(merged);
  }
  d.prepare(
    `UPDATE b2b_page_digests
       SET summary_json = ?
         ${meta ? ', process_version = ?' : ''}
       WHERE id = ?`
  ).run(...(meta ? [JSON.stringify(summary), processVersion, id] : [JSON.stringify(summary), id]));
}

export interface B2bCompanyRow {
  id: string;
  icpId: string;
  name: string;
  dedupeKey: string;
  source: 'bid' | 'recruit' | 'gongshang' | 'b2b' | 'media';
  sourceUrl: string;
  website: string;
  region: string;
  scale: string;
  signals: string[];
  /** V3 弱关联标签（T-07-025/026）：relevant/partial/noise；noise 不入库，partial 低置信 */
  relevance?: 'relevant' | 'partial' | 'noise';
  relevanceScore?: number;
  /** 来源浏览日志 id（T-11-034 预埋） */
  logId?: string;
  /** V3 跨类型归一名（T-11-006）：不含源类型的去重键；同司 bid+media 合并 */
  dedupeNorm?: string;
  score: number;
  status: 'New' | 'Imported' | 'Ignored';
  firstSeenAt: string;
  updatedAt: string;
}

interface B2bCompanyDbRow {
  id: string;
  icp_id: string;
  name: string;
  dedupe_key: string;
  source: B2bCompanyRow['source'];
  source_url: string;
  website: string;
  region: string;
  scale: string;
  signals: string;
  score: number;
  status: B2bCompanyRow['status'];
  first_seen_at: string;
  updated_at: string;
  relevance: B2bCompanyRow['relevance'] | null;
  relevance_score: number | null;
  log_id: string | null;
  dedupe_norm: string | null;
}

function mapCompanyRow(r: B2bCompanyDbRow): B2bCompanyRow {
  return {
    id: r.id,
    icpId: r.icp_id,
    name: r.name,
    dedupeKey: r.dedupe_key,
    source: r.source,
    sourceUrl: r.source_url,
    website: r.website,
    region: r.region,
    scale: r.scale,
    signals: safeParse<string[]>(r.signals, []),
    score: r.score,
    status: r.status,
    firstSeenAt: r.first_seen_at,
    updatedAt: r.updated_at,
    relevance: r.relevance ?? undefined,
    relevanceScore: r.relevance_score ?? undefined,
    logId: r.log_id ?? undefined,
    dedupeNorm: r.dedupe_norm ?? undefined,
  };
}

/** T-07-012：ICP 关键词命中统计（每词命中 digest 数，跨全库） */
export function b2bKeywordHitStats(): Array<{ keyword: string; hits: number }> {
  const rows = getDb()
    .prepare(`SELECT keywords_hit FROM b2b_page_digests WHERE keywords_hit != '[]'`)
    .all() as Array<{ keywords_hit: string }>;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const kws = safeParse<string[]>(r.keywords_hit, []);
    for (const k of kws) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([keyword, hits]) => ({ keyword, hits }))
    .sort((a, b) => b.hits - a.hits);
}

/** 企业线索池查询（按评分倒序；可按最低分/状态过滤；partial 默认隐藏，T-07-029） */
export function b2bCompanyList(query?: { minScore?: number; status?: B2bCompanyRow['status']; includePartial?: boolean }): B2bCompanyRow[] {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query?.minScore && query.minScore > 1) {
    clauses.push('score >= @minScore');
    params.minScore = query.minScore;
  }
  if (query?.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (!query?.includePartial) {
    // partial 低置信线索默认隐藏（历史行为：relevance 为 NULL 的旧数据照常显示）
    clauses.push(`(relevance IS NULL OR relevance != 'partial')`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = getDb()
    .prepare(`SELECT * FROM b2b_companies ${where} ORDER BY score DESC, updated_at DESC`)
    .all(params) as B2bCompanyDbRow[];
  return rows.map(mapCompanyRow);
}

/**
 * 企业线索批量入库（③ 清洗补全的去重落点）：按 dedupe_key 去重——
 * 已存在（同 key）的记录保留原评分与状态（评分取更高者更新），信号取并集，返回新建数量。
 */
export function b2bCompanyUpsertBatch(
  entries: B2bCompanyRow[]
): { created: number; deduped: number; rows: B2bCompanyRow[] } {
  const d = getDb();
  const stmt = d.prepare(
    `INSERT INTO b2b_companies
       (id, icp_id, name, dedupe_key, source, source_url, website, region, scale, signals, score, status, first_seen_at, updated_at, relevance, relevance_score, log_id, dedupe_norm)
     VALUES
       (@id, @icpId, @name, @dedupeKey, @source, @sourceUrl, @website, @region, @scale, @signals, @score, @status, @firstSeenAt, @updatedAt, @relevance, @relevanceScore, @logId, @dedupeNorm)
     ON CONFLICT(dedupe_key) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE b2b_companies.name END,
       icp_id = excluded.icp_id,
       region = CASE WHEN excluded.region != '' THEN excluded.region ELSE b2b_companies.region END,
       scale = CASE WHEN excluded.scale != '' THEN excluded.scale ELSE b2b_companies.scale END,
       website = CASE WHEN excluded.website != '' THEN excluded.website ELSE b2b_companies.website END,
       score = MAX(score, excluded.score),
       signals = (
         SELECT json_group_array(DISTINCT value)
         FROM json_each(b2b_companies.signals)
         UNION
         SELECT value FROM json_each(excluded.signals)
       ),
       source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE b2b_companies.source_url END,
       relevance = COALESCE(excluded.relevance, b2b_companies.relevance),
       relevance_score = COALESCE(excluded.relevance_score, b2b_companies.relevance_score),
       log_id = COALESCE(excluded.log_id, b2b_companies.log_id),
       updated_at = excluded.updated_at`
  );
  const selStmt = d.prepare('SELECT id FROM b2b_companies WHERE dedupe_key = ?');
  let created = 0;
  let deduped = 0;
  const rows: B2bCompanyRow[] = [];
  const normStmt = d.prepare('SELECT * FROM b2b_companies WHERE dedupe_norm = ? LIMIT 1');
  const mergeStmt = d.prepare(
    `UPDATE b2b_companies SET
       score = MAX(score, @score),
       signals = @signals,
       region = CASE WHEN @region != '' THEN @region ELSE region END,
       source_url = CASE WHEN @sourceUrl != '' THEN @sourceUrl ELSE source_url END,
       relevance = COALESCE(@relevance, relevance),
       relevance_score = COALESCE(@relevanceScore, relevance_score),
       log_id = COALESCE(@logId, log_id),
       updated_at = @updatedAt
     WHERE id = @existingId`
  );
  const tx = d.transaction((items: B2bCompanyRow[]) => {
    for (const item of items) {
      const params = {
        ...item,
        signals: JSON.stringify(item.signals),
        relevance: item.relevance ?? null,
        relevanceScore: item.relevanceScore ?? null,
        logId: item.logId ?? null,
        dedupeNorm: item.dedupeNorm ?? null,
      };
      // T-11-008：先按归一键查（跨类型合并），命中即 JS 合并（评分取高/信号并集），不再插入
      const normHit = item.dedupeNorm
        ? (normStmt.get(item.dedupeNorm) as B2bCompanyDbRow | undefined)
        : undefined;
      if (normHit && normHit.dedupe_key !== item.dedupeKey) {
        const existing = mapCompanyRow(normHit);
        const mergedSignals = [...new Set([...existing.signals, ...item.signals])];
        mergeStmt.run({
          existingId: normHit.id,
          score: Math.max(existing.score, item.score),
          signals: JSON.stringify(mergedSignals),
          region: item.region ?? '',
          sourceUrl: item.sourceUrl ?? '',
          relevance: item.relevance ?? null,
          relevanceScore: item.relevanceScore ?? null,
          logId: item.logId ?? null,
          updatedAt: item.updatedAt,
        });
        deduped += 1;
        rows.push({ ...existing, score: Math.max(existing.score, item.score), signals: mergedSignals });
        continue;
      }
      const existed = selStmt.get(item.dedupeKey) as { id: string } | undefined;
      if (existed) deduped += 1;
      else created += 1;
      stmt.run(params);
      rows.push(item);
    }
  });
  tx(entries);
  return { created, deduped, rows };
}

export function b2bCompanySetStatus(id: string, status: B2bCompanyRow['status']): void {
  getDb()
    .prepare('UPDATE b2b_companies SET status = @status, updated_at = @updatedAt WHERE id = @id')
    .run({ status, updatedAt: new Date().toISOString(), id });
}

/** 按主键精确查询单条企业（避免全表加载） */
export function b2bCompanyGetById(id: string): B2bCompanyRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_companies WHERE id = ?')
    .get(id) as B2bCompanyDbRow | undefined;
  return row ? mapCompanyRow(row) : undefined;
}

/** 重置 B 端获客工作流（用户决策 2026-09-28）：清空全部工作流数据，幂等可重复执行 */
export function b2bResetWorkflow(): { cleared: string[] } {
  const d = getDb();
  const tables = [
    'b2b_companies',
    'b2b_browse_logs',
    'b2b_browse_sessions',
    'b2b_page_digests',
    'b2b_sites',
    'b2b_sources',
    'b2b_icp',
    'b2b_meta',
  ];
  const cleared: string[] = [];
  const tx = d.transaction(() => {
    for (const t of tables) {
      try {
        d.prepare(`DELETE FROM ${t}`).run();
        cleared.push(t);
      } catch {
        // 表不存在（旧库未迁移到该模块）——跳过
      }
    }
  });
  tx();
  return { cleared };
}

/** 批量更新企业状态（事务原子操作，配合 leadBatchInsert 使用） */
export function b2bCompanySetStatusBatch(ids: string[], status: B2bCompanyRow['status']): void {
  if (ids.length === 0) return;
  const d = getDb();
  const stmt = d.prepare('UPDATE b2b_companies SET status = @status, updated_at = @updatedAt WHERE id = @id');
  const now = new Date().toISOString();
  const tx = d.transaction((items: string[]) => {
    for (const id of items) stmt.run({ status, updatedAt: now, id });
  });
  tx(ids);
}
