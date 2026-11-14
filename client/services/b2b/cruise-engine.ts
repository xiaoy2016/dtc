/**
 * V3 自主巡航引擎（WP-08）——代替人在网站池里慢慢看（R1/R6）。
 *
 * 状态机：idle → entering → reading → summarizing → linking → (rerouting|cooldown) → next-site → closing
 * 红线：全程前台可见（驱动用户浏览器列的 webview）；不登录自动化；风控→冷却→跳站，绝不硬闯。
 * 柔性路由（R3）：登录墙 → publicPaths(≤2) → 换下一站 → 全墙优雅收尾。
 * 预算（R6）：每站页数/分钟 + 全局分钟；活锁防护：连续 3 页零收益换站；同站每日频次 ≤3。
 */
import { webContents as electronWebContents, type WebContents } from 'electron';
import { secureRead } from '../secure-store';
import { SECURE_KEY } from '../../shared/secure-keys';
import type {
  AiPageSummary,
  B2bCruiseConfig,
  B2bCruiseEvent,
  B2bCruiseSession,
  B2bLoginState,
  B2bRecoveryMode,
  B2bSite,
  PageDigest,
} from '../../shared/contract';
import {
  detectLoginState,
  routeOnLoginWall,
  reportWallHit,
  reportSiteOk,
  isInCooldown,
  hasNextSite,
  wallEventMessage,
  siteKeyOf,
  LOGIN_PROBE_SCRIPT,
  type LoginSiteRef,
} from '../b2b-login';
import { buildPageDigest } from './reader/digest-builder';
import { addDigestToPool, type DigestPool } from './reader/pool';
import { extractLeads } from './lead-extractor';
import { buildCompanyRows } from '../b2b';
import {
  b2bIcpGet,
  b2bCompanyUpsertBatch,
  b2bMetaGet,
  b2bMetaSet,
  b2bCkptUpsert,
  b2bCkptListBySession,
  b2bCkptRemoveIncomplete,
  b2bDigestGetByUrlHash,
  type B2bIcpRow,
  type B2bCkptStage,
  type B2bCkptStatus,
  type B2bSessionRow,
  type B2bDigestRow,
} from '../sqlite';
import { redactLog } from '../../shared/untrusted';
import {
  logSessionStart,
  logSessionEnd,
  setSessionStatus,
  logSiteEnter,
  logPageLoaded,
  logSummarized,
  logLoginWall,
  logRerouted,
  logCooldown,
  logSkippedBudget,
  updateSessionRuntime,
  getSession,
  listSessions,
  saveDigest,
  attachSummary,
} from '../browse-logger';
import {
  summarizeBatch,
  summarizeSessionOverview,
  PROMPT_VER,
  type AiSummaryConfig,
} from './ai-summarizer';
import { GUEST_TEXT_SCRIPT_V2, GUEST_LINKS_SCRIPT_V2, type GuestTextV2 } from './guest-scripts';
import { siteListAll } from '../b2b-sites';
import { behaviorFor, buildScrollScript, buildSearchFillScript, lognormalPause } from './human-behavior';
import { classifyCruiseError, backoffMs, MAX_RETRY_ATTEMPTS } from './retry-policy';

/* ---------- 引擎可注入的 webview 最小接口（测试用 mock 替换） ---------- */

export interface EngineWc {
  getURL(): string;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string): Promise<unknown>;
  isDestroyed(): boolean;
}

type WcProvider = () => EngineWc | null;

const defaultWcProvider: WcProvider = () => {
  const id = engine.currentWebContentsId;
  if (!id) return null;
  try {
    const wc = electronWebContents.fromId(id);
    if (wc && !wc.isDestroyed()) return wc as unknown as EngineWc;
  } catch { /* destroyed */ }
  return null;
};

/* ---------- 事件通道（main.ts 注入 mainWindow 发送器） ---------- */

let eventSender: ((ev: B2bCruiseEvent) => void) | null = null;

export function setCruiseEventSender(fn: ((ev: B2bCruiseEvent) => void) | null): void {
  eventSender = fn;
}

/** 事件节流（WP-13 T-13-003/004）：同 phase+level 1s 内去重；error/done 永不节流 */
const eventThrottleMap = new Map<string, number>();
const THROTTLE_MAX_ENTRIES = 200;

export function shouldThrottleEvent(ev: B2bCruiseEvent, now = Date.now()): boolean {
  if (ev.level === 'error' || ev.phase === 'done') return false;
  const key = `${ev.phase}:${ev.level}`;
  const last = eventThrottleMap.get(key);
  if (last !== undefined && now - last < 1000) return true;
  // 定期清理过期条目，防止 Map 无限增长
  if (eventThrottleMap.size > THROTTLE_MAX_ENTRIES) {
    for (const [k, t] of eventThrottleMap) {
      if (now - t > 5000) eventThrottleMap.delete(k);
    }
  }
  eventThrottleMap.set(key, now);
  return false;
}

export function __resetEventThrottleForTests(): void {
  eventThrottleMap.clear();
}

function emitEvent(ev: B2bCruiseEvent): void {
  if (shouldThrottleEvent(ev)) return;
  try { eventSender?.(ev); } catch { /* 发送失败不影响引擎 */ }
}

/* ---------- 每日频次（T-08-053..055） ---------- */

export function dailyKey(siteId: string, now = new Date()): string {
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return `cruise_daily_${siteId}_${ymd}`;
}

export function dailyCount(siteId: string): number {
  const raw = b2bMetaGet(dailyKey(siteId));
  return raw ? Number(raw) || 0 : 0;
}

export function bumpDaily(siteId: string): void {
  b2bMetaSet(dailyKey(siteId), String(dailyCount(siteId) + 1));
}

const DAILY_LIMIT = 3;

/* ---------- 搜索 URL 模板（T-08-039：链接稀疏时按 ICP 关键词构造搜索页） ---------- */

const SEARCH_TEMPLATES: Record<string, (kw: string) => string> = {
  'baidu.com': (kw) => `https://www.baidu.com/s?wd=${encodeURIComponent(kw)}`,
  'bing.com': (kw) => `https://www.bing.com/search?q=${encodeURIComponent(kw)}`,
  'douyin.com': (kw) => `https://www.douyin.com/search/${encodeURIComponent(kw)}?type=video`,
  'kuaishou.com': (kw) => `https://www.kuaishou.com/search/${encodeURIComponent(kw)}`,
  '1688.com': (kw) => `https://s.1688.com/selloffer/offer_search.htm?keywords=${encodeURIComponent(kw)}`,
  'qcc.com': (kw) => `https://www.qcc.com/web/search?key=${encodeURIComponent(kw)}`,
  'tianyancha.com': (kw) => `https://www.tianyancha.com/search?key=${encodeURIComponent(kw)}`,
  'aiqicha.baidu.com': (kw) => `https://aiqicha.baidu.com/s?q=${encodeURIComponent(kw)}`,
};

/* ---------- 引擎主体 ---------- */

type EngineState =
  | 'idle' | 'entering' | 'reading' | 'summarizing' | 'linking'
  | 'rerouting' | 'cooldown' | 'closing';

const DEFAULT_CONFIG: Required<B2bCruiseConfig> = {
  perSitePages: 5,
  perSiteMinutes: 8,
  globalMinutes: 30,
  allowSearchFill: true,
  aiSummaryMode: 'ai',
  searchKeywordsPerSite: 3,
  detailsPerKeyword: 3,
};

const RISK_TEXT_RE = /(安全验证|拖动滑块|访问过于频繁|验证码|异常流量)/;
const RISK_URL_RE = /(captcha|verify|security-check|wappass)/i;

/** 站点路径经验（自愈记忆）：走不通的路径记下来，下次会话直接绕开 */
interface SitePathKnowledge {
  /** 该站有效的搜索方式：fill=页内填充 url=网址直达 */
  searchMode?: 'fill' | 'url';
  /** 已证实无结果的关键词（结果页 0 条） */
  deadKeywords?: string[];
  /** 评论展开是否有效 */
  commentsOk?: boolean;
  updatedAt?: string;
}
const pathKeyOf = (siteId: string) => `cruise_path_${siteId}`;

export interface EngineStartInput {
  config?: B2bCruiseConfig;
  siteIds?: string[];
  webContentsId?: number;
  ai?: { provider: 'openai' | 'deepseek' | 'custom'; model: string; baseUrl?: string };
  /** 测试钩子：每站完成后回调（暂停/停止的确定性测试用） */
  __afterSite?: (siteIdx: number, engine: CruiseEngine) => Promise<void>;
  /** 测试钩子：覆盖 sleep（0 = 零等待） */
  __sleepMs?: number;
}

/** 从事实库 digest 行重建 PageDigest（T-F4-003 恢复重入库段用，ADR-0012） */
function rebuildDigest(fact: B2bDigestRow): PageDigest {
  const e = fact.entities ?? {};
  return {
    digestId: fact.id,
    url: fact.url,
    title: fact.title,
    headings: fact.headings,
    blocks: fact.blocks,
    entities: {
      companies: e.companies ?? [],
      regions: e.regions ?? [],
      dates: e.dates ?? [],
      amounts: e.amounts ?? [],
    },
    keywordsHit: fact.keywordsHit,
    relevancePre: fact.relevancePre,
    createdAt: fact.createdAt,
  };
}

class CruiseEngine {
  state: EngineState = 'idle';
  currentWebContentsId: number | null = null;
  wcProvider: WcProvider = defaultWcProvider;

  private sessionId: string | null = null;
  /** 第几次运行（崩溃次数可观测，T-F4-002） */
  private runSeq = 0;
  /** 恢复核对产物：digest 已落库但入库未 done 的重入库段（ADR-0012，runLoop 开头消化） */
  private pendingReingest: Array<{ digest: PageDigest; siteId: string }> = [];
  private queue: B2bSite[] = [];
  private siteCursor = 0;
  private config: Required<B2bCruiseConfig> = { ...DEFAULT_CONFIG };
  private aiCfg: AiSummaryConfig | null = null;

  private stopRequested = false;
  private paused = false;

  private pool: DigestPool = new Map();
  private sessionDigests: PageDigest[] = [];
  private pageSummaries: AiPageSummary[] = [];
  private triedUrls = new Map<string, Set<string>>();
  private keywordsUsedBySite = new Map<string, number>();
  /** 标准浏览路径：结果页收集的详情队列（搜索→结果→详情×N→下一个词） */
  private pendingDetails: string[] = [];
  /** 当前页链接快照（pickNextUrl 开头提取，collectItems 消费） */
  private pendingLinksCache: Array<{ label: string; href: string; context?: string }> | null = null;
  /** 路径自愈：当前站的路径经验 + 失败计数 */
  private pathK: SitePathKnowledge = {};
  private currentKw: string | null = null;
  /** 最近一次搜索的检查点定位 URL（死词 failed 标记需命中同一行，T-F4-002） */
  private lastSearchUrl: string | null = null;
  private fillFailStreak = 0;
  /** 连续无结果关键词计数（搜索被拦截/无内容的快速换站信号） */
  private deadKeywordStreak = 0;
  /** 连续导航失败计数（≥3 站 = 浏览器列异常，暂停而非烧完队列） */
  private loadFailStreak = 0;
  private lastNavError = '';
  /** AI 摘要连续失败计数（≥5 → 降级 local 模式 + 播报，ADR-0013） */
  private aiFailStreak = 0;
  private stats = { pages: 0, digests: 0, leads: 0, loginWalls: 0, reroutes: 0, cooldowns: 0, skippedBudget: 0, emptyPages: 0 };
  private startedAt = 0;
  private siteStartedAt = 0;
  private sitePages = 0;
  private zeroGainStreak = 0;
  private lastSummaryText: B2bCruiseSession | null = null;
  /** 测试钩子：每站完成后回调（暂停/停止确定性测试） */
  private afterSiteHook: ((siteIdx: number, engine: CruiseEngine) => Promise<void>) | null = null;

  /** 统一可中断等待（暂停/停止都立即醒） */
  private async nap(ms: number): Promise<void> {
    const real = this.testSleepMs ?? ms;
    const end = Date.now() + real;
    while (Date.now() < end) {
      if (this.stopRequested) return;
      if (this.paused) return;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, Math.min(100, end - Date.now())));
    }
  }

  private testSleepMs?: number;

  private getWc(): EngineWc | null {
    const wc = this.wcProvider();
    if (!wc || wc.isDestroyed()) return null;
    return wc;
  }

  private asLoginRef(site: B2bSite): LoginSiteRef {
    return { id: site.id, name: site.name, homepage: site.homepage, loginPolicy: site.loginPolicy, publicPaths: site.publicPaths };
  }

  private siteTried(siteId: string): Set<string> {
    if (!this.triedUrls.has(siteId)) this.triedUrls.set(siteId, new Set());
    return this.triedUrls.get(siteId)!;
  }

  private persistRuntime(): void {
    if (!this.sessionId) return;
    updateSessionRuntime(this.sessionId, {
      siteQueue: this.queue.map((s) => s.id),
      currentSiteId: this.queue[this.siteCursor]?.id,
      stats: this.stats,
      stageCursor: this.state,
      runSeq: this.runSeq,
    });
  }

  /** 页级检查点写入（T-F4-002，ADR-0011）：阶段边界同步写，失败不阻塞浏览 */
  private markCkpt(
    stage: B2bCkptStage,
    url: string,
    status: B2bCkptStatus,
    payload?: Record<string, unknown>,
    lastError?: string
  ): void {
    if (!this.sessionId) return;
    try {
      b2bCkptUpsert({
        sessionId: this.sessionId,
        siteId: this.queue[this.siteCursor]?.id ?? '',
        stage,
        url,
        payload,
        status,
        lastError: lastError ? redactLog(lastError) : undefined,
        bumpAttempts: status === 'failed',
      });
    } catch { /* 检查点写失败不影响浏览（对齐 browse-logger 铁律） */ }
  }

  /* ---------- 生命周期 ---------- */

  async start(input: EngineStartInput): Promise<B2bCruiseSession> {
    if (this.state !== 'idle' && this.state !== 'closing') {
      throw new Error('巡航会话已在进行中，请先停止当前会话');
    }
    // 重启残留防御（T-F4-003，ADR-0012）：引擎 idle 但库里挂着 running 会话（异常退出残留）
    // → 标 interrupted 保留恢复对象（不再消灭）；paused 会话保留，交由恢复决策处理
    try {
      for (const s of listSessions(5).filter((x) => x.status === 'running')) {
        setSessionStatus(s.id, 'interrupted');
      }
    } catch { /* 清理失败不阻塞启动 */ }
    this.stopRequested = false;
    this.paused = false;
    this.pool = new Map();
    this.sessionDigests = [];
    this.pageSummaries = [];
    this.triedUrls = new Map();
    this.keywordsUsedBySite = new Map();
    this.pendingDetails = [];
    this.pendingReingest = [];
    this.lastSearchUrl = null;
    this.loadFailStreak = 0;
    this.lastNavError = '';
    this.aiFailStreak = 0;
    this.stats = { pages: 0, digests: 0, leads: 0, loginWalls: 0, reroutes: 0, cooldowns: 0, skippedBudget: 0, emptyPages: 0 };
    this.siteCursor = 0;
    this.zeroGainStreak = 0;
    this.testSleepMs = input.__sleepMs;
    this.currentWebContentsId = input.webContentsId ?? null;
    this.afterSiteHook = input.__afterSite ?? null;

    this.config = { ...DEFAULT_CONFIG, ...(input.config ?? {}) };
    // 预算夹取（T-08-057）
    this.config.perSitePages = Math.max(1, Math.min(20, this.config.perSitePages));
    this.config.perSiteMinutes = Math.max(1, Math.min(60, this.config.perSiteMinutes));
    this.config.globalMinutes = Math.max(1, Math.min(180, this.config.globalMinutes));
    this.config.detailsPerKeyword = Math.max(1, Math.min(10, this.config.detailsPerKeyword));

    const wc = this.getWc();
    if (!wc) {
      throw new Error('找不到浏览器列页面（请先在 B 端工作台打开浏览器列）');
    }

    // 站点队列：启用站点（siteIds 优先序），排除冷却/当日超频
    const all = siteListAll().filter((s) => s.enabled);
    const ordered: B2bSite[] = [];
    for (const id of input.siteIds ?? []) {
      const s = all.find((x) => x.id === id);
      if (s) ordered.push(s);
    }
    for (const s of all) {
      if (!ordered.includes(s)) ordered.push(s);
    }
    const runnable = ordered.filter((s) => !isInCooldown(s.id) && dailyCount(s.id) < DAILY_LIMIT);
    const skipped = ordered.length - runnable.length;
    if (runnable.length === 0) {
      throw new Error('网站池没有可浏览的站点（全部冷却或达到当日频次上限）');
    }
    this.queue = runnable;

    // AI 配置（T-08-062 前置）：Key 主进程注入
    this.aiCfg = null;
    if (input.ai && (this.config.aiSummaryMode === 'ai')) {
      try {
        const apiKey = await secureRead(SECURE_KEY.aiApiKey);
        if (apiKey) this.aiCfg = { provider: input.ai.provider, model: input.ai.model, baseUrl: input.ai.baseUrl, apiKey };
      } catch { /* 无 Key → local 模式 */ }
    }

    const session = logSessionStart({
      id: `cru_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      budgets: { ...this.config },
      siteQueue: this.queue.map((s) => s.id),
    });
    if (!session) throw new Error('会话创建失败');
    this.sessionId = session.id;
    this.runSeq = 1;
    this.startedAt = Date.now();
    this.lastSummaryText = null;
    this.persistRuntime();
    emitEvent({ phase: 'done', level: 'info', message: `巡航开始：${this.queue.length} 站${skipped > 0 ? `（${skipped} 站因冷却/频次跳过）` : ''}` });

    // 异步主循环（start 立即返回会话快照；进度经事件推送）
    void this.runLoop().catch((e) => {
      this.state = 'closing';
      logSessionEnd(this.sessionId ?? '', 'failed');
      emitEvent({ phase: 'error', level: 'error', message: `巡航异常终止：${(e as Error).message?.slice(0, 120) ?? e}` });
    });

    return this.snapshot(session.id);
  }

  private snapshot(sessionId: string): B2bCruiseSession {
    const row = getSession(sessionId);
    return {
      id: sessionId,
      status: row?.status ?? 'running',
      budgets: this.config,
      siteQueue: this.queue.map((s) => s.id),
      currentSiteId: this.queue[this.siteCursor]?.id,
      startedAt: new Date(this.startedAt).toISOString(),
      stats: this.stats,
    };
  }

  status(): B2bCruiseSession | null {
    if (!this.sessionId) return null;
    return this.snapshot(this.sessionId);
  }

  pause(): B2bCruiseSession | null {
    if (!this.sessionId) return null;
    this.paused = true;
    this.persistRuntime();
    setSessionStatus(this.sessionId, 'paused');
    emitEvent({ phase: 'done', level: 'info', message: '巡航已暂停（现场已保留，可恢复）' });
    return this.status();
  }

  resume(): B2bCruiseSession | null {
    if (!this.sessionId) {
      // 跨重启恢复（T-F4-003，ADR-0012）：优先 interrupted（崩溃残留），其次 paused（暂停残留）
      const rows = listSessions(5);
      const latest = rows.find((s) => s.status === 'interrupted') ?? rows.find((s) => s.status === 'paused');
      if (!latest) throw new Error('没有可恢复的巡航会话');
      this.restoreFromDisk(latest);
    }
    this.paused = false;
    this.stopRequested = false;
    emitEvent({ phase: 'done', level: 'info', message: `巡航已恢复（第 ${this.runSeq} 次运行）` });
    if (this.state === 'idle' || this.state === 'closing') {
      // 引擎循环不在跑（跨重启）：重新拉起
      void this.runLoop().catch(() => { /* 与 start 同款兜底 */ });
    }
    return this.status();
  }

  /**
   * 跨重启恢复（T-F4-003，ADR-0012）：从持久化会话骨架 + 页级检查点重建引擎态。
   * 预算语义：startedAt 保留审计原值，globalMinutes 以恢复时刻重新起算（this.startedAt = now）。
   */
  private restoreFromDisk(latest: B2bSessionRow): void {
    this.config = { ...DEFAULT_CONFIG, ...(latest.budgets as B2bCruiseConfig) };
    // 预算夹取（与 start 同款）
    this.config.perSitePages = Math.max(1, Math.min(20, this.config.perSitePages));
    this.config.perSiteMinutes = Math.max(1, Math.min(60, this.config.perSiteMinutes));
    this.config.globalMinutes = Math.max(1, Math.min(180, this.config.globalMinutes));
    this.config.detailsPerKeyword = Math.max(1, Math.min(10, this.config.detailsPerKeyword));

    const enabledIds = new Set(siteListAll().filter((s) => s.enabled).map((s) => s.id));
    this.queue = latest.siteQueue
      .map((id) => siteListAll().find((s) => s.id === id))
      .filter((s): s is B2bSite => Boolean(s) && enabledIds.has(s!.id));
    // 恢复到持久化的当前站点（而非从头重跑）
    const cursorIdx = latest.currentSiteId ? this.queue.findIndex((s) => s.id === latest.currentSiteId) : -1;
    this.siteCursor = cursorIdx >= 0 ? cursorIdx : 0;
    this.stats = {
      pages: 0, digests: 0, leads: 0, loginWalls: 0, reroutes: 0, cooldowns: 0, skippedBudget: 0, emptyPages: 0,
      ...(latest.stats ?? {}),
    };
    this.triedUrls = new Map();
    this.keywordsUsedBySite = new Map();
    this.pendingDetails = [];
    this.lastSearchUrl = null;
    this.pool = new Map();
    this.sessionDigests = [];
    this.pageSummaries = [];
    this.zeroGainStreak = 0;
    this.sessionId = latest.id;
    this.runSeq = (latest.runSeq ?? 0) + 1;
    // 预算重新起算：恢复时刻即新全局预算起点（审计原 startedAt 留在库中）
    this.startedAt = Date.now();
    this.siteStartedAt = Date.now();
    this.sitePages = 0;

    this.reconcile(latest.id);
    this.persistRuntime();
  }

  /**
   * intent × fact 恢复核对（T-F4-003，ADR-0012）：检查点为意向、实际数据为事实，取交集推进。
   * 产物：① triedUrls（仅检查点 done 重建——browse_logs 的 url 已脱敏不可精确匹配，不参与回环防护）
   * ② 「写库成功、检查点未写」崩溃窗口的事实补齐（跳过重读，digest 不重复落库）
   * ③ 入库未 done 的 digest 推入重入库段（upsert 幂等，不产生重复线索）
   * ④ 关键词预算/定位与详情队列恢复。
   */
  private reconcile(sessionId: string): void {
    const ckpts = b2bCkptListBySession(sessionId);
    const digestDone = new Set(
      ckpts.filter((c) => c.stage === 'digest-saved' && c.status === 'done').map((c) => c.urlHash)
    );
    const leadsDone = new Set(
      ckpts.filter((c) => c.stage === 'leads-ingested' && c.status === 'done').map((c) => c.urlHash)
    );
    const detailDone = new Set<string>();
    const reread = new Set<string>();
    const siteByUrl = (url: string): B2bSite | undefined => {
      try {
        const host = new URL(url).hostname.replace(/^www\./, '');
        return this.queue.find((s) => {
          try { return new URL(s.homepage).hostname.replace(/^www\./, '') === host; } catch { return false; }
        });
      } catch { return undefined; }
    };

    for (const c of ckpts) {
      if (c.stage !== 'detail-page' || !c.url) continue;
      if (c.status === 'done') { detailDone.add(c.url); continue; }
      // incomplete/failed：核对事实
      const fact = c.urlHash ? b2bDigestGetByUrlHash(c.urlHash) : undefined;
      if (fact) {
        // 崩溃窗口「digest 已落库、检查点未写 done」：fact 补齐意向，跳过重读（无重复）
        detailDone.add(c.url);
        b2bCkptUpsert({ sessionId, siteId: c.siteId, stage: 'detail-page', url: c.url, status: 'done' });
        if (!digestDone.has(c.urlHash)) {
          b2bCkptUpsert({ sessionId, siteId: c.siteId, stage: 'digest-saved', url: c.url, payload: { digestId: fact.id }, status: 'done' });
          digestDone.add(c.urlHash);
        }
        if (!leadsDone.has(c.urlHash)) {
          // 入库段未 done：线索走 upsert 幂等，重跑不产生重复行
          this.pendingReingest.push({ digest: rebuildDigest(fact), siteId: c.siteId });
        }
      } else {
        // digest 未落库 → 该页未完成，恢复后重读（无丢失）；不进 triedUrls 回环防护
        reread.add(c.url);
      }
    }
    for (const u of detailDone) { const s = siteByUrl(u); if (s) this.siteTried(s.id).add(u); }
    for (const u of reread) { const s = siteByUrl(u); if (s) this.siteTried(s.id).delete(u); }

    // 关键词预算恢复：done+failed 的 distinct keyword 计数（死词也耗预算）；定位最近一次成功搜索
    const usedKw = new Map<string, Set<string>>();
    let lastOkKw: { siteId: string; kw: string; url: string } | null = null;
    for (const c of ckpts) {
      if (c.stage !== 'keyword-search' || (c.status !== 'done' && c.status !== 'failed')) continue;
      const kw = typeof c.payload.keyword === 'string' ? c.payload.keyword : '';
      if (!kw) continue;
      const set = usedKw.get(c.siteId) ?? new Set<string>();
      set.add(kw);
      usedKw.set(c.siteId, set);
      if (c.status === 'done') lastOkKw = { siteId: c.siteId, kw, url: c.url };
    }
    for (const [siteId, set] of usedKw) this.keywordsUsedBySite.set(siteId, set.size);
    if (lastOkKw && lastOkKw.siteId === this.queue[this.siteCursor]?.id) {
      this.currentKw = lastOkKw.kw;
      this.lastSearchUrl = lastOkKw.url;
    }

    // 详情队列恢复：最后一个 result-page done 的队列快照，剔除已成功页（intent × fact 交集）
    const lastResult = [...ckpts].reverse().find((c) => c.stage === 'result-page' && c.status === 'done');
    if (lastResult && Array.isArray(lastResult.payload.details)) {
      const site = this.queue.find((s) => s.id === lastResult.siteId);
      if (site) {
        this.siteCursor = Math.max(0, this.queue.findIndex((s) => s.id === site.id));
        const tried = this.siteTried(site.id);
        this.pendingDetails = (lastResult.payload.details as string[]).filter((u) => !tried.has(u));
      }
    }
  }

  stop(): B2bCruiseSession | null {
    this.stopRequested = true;
    this.paused = false;
    return this.status();
  }

  /**
   * 恢复显式决策（T-F4-005，ADR-0014）：恢复是用户的显式决策，不是引擎的隐式行为。
   *  - continue：按核对算法只续未完成/失败节点（resume 走 restoreFromDisk + reconcile）
   *  - restart-incomplete：incomplete/failed 节点从检查点抹掉（置回待执行）→ 从最近安全检查点重新进入
   *  - terminate：会话置 stopped，检查点保留（可后续再决策），不清理数据
   * 红线：恢复执行重新进入站点时，登录态/验证码/风控一律按既有红线处理（暂停 + 播报，绝不硬闯）。
   */
  async recover(mode: B2bRecoveryMode, webContentsId?: number): Promise<B2bCruiseSession | null> {
    const rows = listSessions(5);
    const latest = rows.find((s) => s.status === 'interrupted') ?? rows.find((s) => s.status === 'paused');
    if (!latest) throw new Error('没有可恢复的巡航会话');
    if (webContentsId) this.currentWebContentsId = webContentsId;
    if (mode === 'terminate') {
      if (this.sessionId === latest.id && this.state !== 'idle') this.stop();
      setSessionStatus(latest.id, 'stopped');
      emitEvent({ phase: 'done', level: 'info', message: '恢复决策：终止会话——检查点与已产出数据保留，可后续再决策' });
      return null;
    }
    if (mode === 'restart-incomplete') {
      const removed = b2bCkptRemoveIncomplete(latest.id);
      emitEvent({ phase: 'done', level: 'info', message: `恢复决策：重跑未完成——${removed} 个未完成节点已置回待执行，从最近安全检查点重新进入` });
    }
    // 跨重启：引擎内存里挂着上一个已结束的会话 → 清掉，让 resume 走 restoreFromDisk
    if (this.sessionId && this.state === 'idle' && this.sessionId !== latest.id) this.sessionId = null;
    return this.resume();
  }

  /** 测试专用：清空引擎内存态（不动 DB）——模拟「进程重启后 sessionId 丢失」的恢复单测入口 */
  __resetForTests(): void {
    this.sessionId = null;
    this.state = 'idle';
    this.paused = false;
    this.stopRequested = false;
    this.pendingReingest = [];
    this.aiFailStreak = 0;
    this.loadFailStreak = 0;
    this.lastNavError = '';
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused && !this.stopRequested) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 80));
    }
  }

  private get globalDeadline(): number {
    return this.startedAt + this.config.globalMinutes * 60_000;
  }

  private get siteDeadline(): number {
    return this.siteStartedAt + this.config.perSiteMinutes * 60_000;
  }

  /* ---------- 主循环 ---------- */

  private async runLoop(): Promise<void> {
    this.state = 'entering';
    // ADR-0012：恢复核对出的重入库段（digest 已落库、入库未 done）——直接 ingestPage，不重读页面
    if (this.pendingReingest.length > 0) {
      this.state = 'linking';
      const reingest = this.pendingReingest;
      this.pendingReingest = [];
      for (const item of reingest) {
        if (this.stopRequested) break;
        const site = this.queue.find((s) => s.id === item.siteId) ?? this.queue[this.siteCursor];
        if (site) this.ingestPage(item.digest, site, undefined);
      }
      emitEvent({ phase: 'ai', level: 'info', message: `恢复核对：${reingest.length} 段已落库 digest 补跑线索入库（幂等）` });
    }
    let finishedNaturally = false;
    try {
      while (!this.stopRequested && this.siteCursor < this.queue.length && Date.now() < this.globalDeadline) {
        await this.waitIfPaused();
        if (this.stopRequested) break;

        const site = this.queue[this.siteCursor];
        this.siteStartedAt = Date.now();
        this.sitePages = 0;
        this.zeroGainStreak = 0;
        this.state = 'entering';
        // 路径自愈：载入该站的历史经验（上次走不通的路径这次直接绕开）
        try {
          const raw = b2bMetaGet(pathKeyOf(site.id));
          this.pathK = raw ? (JSON.parse(raw) as SitePathKnowledge) : {};
        } catch { this.pathK = {}; }
        this.currentKw = null;
        this.fillFailStreak = 0;
        bumpDaily(site.id);

        // ===== entering（登录探测 + 风控探测，柔性路由 R3）=====
        const wc = this.getWc();
        if (!wc) {
          // 用户关闭浏览器列：暂停保现场（T-08-022/024）
          this.pause();
          emitEvent({ phase: 'error', level: 'warn', message: '浏览器列已关闭，巡航自动暂停（重新打开后可恢复）' });
          await this.waitIfPaused();
          if (this.stopRequested) break;
          continue;
        }
        logSiteEnter(this.sessionId ?? '', site.id, site.homepage);
        const entered = await this.navigateWc(wc, site.homepage, site);
        if (!entered) {
          // 站点首页加载/渲染失败：播报原因 + 跳过该站，继续往下跑（用户决策 2026-09-28：不暂停）
          this.loadFailStreak += 1;
          emitEvent({ phase: 'error', level: 'warn', message: `「${site.name}」页面加载异常（${this.lastNavError.slice(0, 60)}），跳过该站继续下一站` });
          if (this.loadFailStreak >= 3) {
            // 人工介入阈值（T-F4-004，ADR-0013）：连续 3 站导航失败 = 浏览器列大概率异常，暂停而非烧完队列
            this.paused = true;
            this.persistRuntime();
            setSessionStatus(this.sessionId ?? '', 'paused');
            emitEvent({ phase: 'error', level: 'error', message: '连续 3 站页面加载失败，浏览器列可能异常，巡航已暂停——建议人工检查浏览器列后恢复' });
            await this.waitIfPaused();
            if (this.stopRequested) break;
          }
          await this.nextSite('load-failed');
          continue;
        }
        this.loadFailStreak = 0;
        // 落地在登录页（站点把入口页 302 到登录）→ 直接换站（天眼查等强制登录站）
        // 覆盖两种形态：path 型 /login?x 与域名型 login.taobao.com（1688 搜索的登录链）
        const landed = wc.getURL() || '';
        if (/\/login(\?|$|\/)|\/signin|passport\.|(^|\/\/|\.)(login|signin|sso)\.[a-z0-9-]+\./i.test(landed)) {
          this.stats.loginWalls += 1;
          logLoginWall(this.sessionId ?? '', site.id, landed, 'logged-out', 'entry-redirect');
          reportWallHit(site.id);
          emitEvent({ phase: 'error', level: 'warn', message: `「${site.name}」入口跳转登录页（未登录），换下一站——登录后可看完整内容` });
          await this.nextSite('login-redirect');
          continue;
        }

        const probe = await this.probePage(wc);
        if (probe.risk) {
          // 风控：冷却 + 跳站（绝不硬闯）
          this.state = 'cooldown';
          this.stats.cooldowns += 1;
          logCooldown(this.sessionId ?? '', site.id, probe.url ?? '', 'risk-page');
          const hit = reportWallHit(site.id);
          emitEvent({
            phase: 'error',
            level: 'error',
            message: hit.cooled
              ? `「${site.name}」风控命中，已冷却 30 分钟并跳过`
              : `「${site.name}」风控/验证页命中，跳过该站`,
          });
          await this.nextSite('risk');
          continue;
        }
        const login = await detectLoginState(wc, this.asLoginRef(site));
        if (login.state === 'logged-out') {
          this.stats.loginWalls += 1;
          logLoginWall(this.sessionId ?? '', site.id, probe.url ?? site.homepage, 'logged-out', 'routing');
          reportWallHit(site.id);
          await this.rerouteOnWall(site);
          continue;
        }
        reportSiteOk(site.id);

        // ===== 每站页循环：entering → reading → summarizing → linking =====
        let nextUrl: string | null = site.homepage;
        let skipNextNavigate = false;
        let forceNavigate = false;
        while (!this.stopRequested && nextUrl && this.sitePages < this.config.perSitePages && Date.now() < this.siteDeadline && Date.now() < this.globalDeadline) {
          await this.waitIfPaused();
          if (this.stopRequested) break;

          if (this.sitePages > 0 || forceNavigate) {
            forceNavigate = false;
            this.state = 'entering';
            if (!skipNextNavigate) {
              const ok = await this.navigateWc(wc, nextUrl, site);
              if (!ok) {
                // 该页加载/渲染失败（重试与检查点已在 navigateWc 内按 ADR-0013 处理）：计入零收益并重新挑选
                this.zeroGainStreak += 2;
                if (this.zeroGainStreak >= 3) {
                  emitEvent({ phase: 'done', level: 'warn', message: `「${site.name}」页面连续加载异常，换下一站` });
                  break;
                }
                const again = await this.pickNextUrl(wc, site, null);
                if (again.navigated) { nextUrl = wc.getURL() || null; skipNextNavigate = true; }
                else { nextUrl = again.url; }
                if (!nextUrl) {
                  emitEvent({ phase: 'done', level: 'info', message: `「${site.name}」这一站看完了，换下一站` });
                  break;
                }
                forceNavigate = true;
                continue;
              }
            }
            const p2 = await this.probePage(wc);
            // 页中导航落地登录页（详情页 302 到 /login，如天眼查公司页）→ 记登录墙换站
            const p2Url = wc.getURL() || '';
            if (/\/login(\?|$)|\/signin|passport\./i.test(p2Url)) {
              this.stats.loginWalls += 1;
              logLoginWall(this.sessionId ?? '', site.id, p2Url, 'logged-out', 'mid-site-redirect');
              reportWallHit(site.id);
              break;
            }
            if (p2.risk) {
              this.stats.cooldowns += 1;
              logCooldown(this.sessionId ?? '', site.id, p2.url ?? nextUrl, 'risk-page');
              reportWallHit(site.id);
              break;
            }
            const l2 = await detectLoginState(wc, this.asLoginRef(site));
            if (l2.state === 'logged-out') {
              this.stats.loginWalls += 1;
              logLoginWall(this.sessionId ?? '', site.id, p2.url ?? nextUrl, 'logged-out', 'mid-site');
              reportWallHit(site.id);
              break;
            }
          }
          skipNextNavigate = false;

          // ===== 回环防护（T-08-012 补全）：这一页已看过 → 不再重复浏览，直接重新挑 =====
          const actualClean = this.cleanUrl(wc.getURL() || nextUrl || '');
          if (this.siteTried(site.id).has(actualClean)) {
            this.zeroGainStreak += 1;
            if (this.zeroGainStreak >= 3) {
              emitEvent({ phase: 'done', level: 'warn', message: `「${site.name}」没有可看的新页面了，换下一站` });
              break;
            }
            const again = await this.pickNextUrl(wc, site, null);
            if (again.navigated) {
              nextUrl = wc.getURL() || null;
              skipNextNavigate = true;
            } else {
              nextUrl = again.url;
            }
            if (!nextUrl) {
              emitEvent({ phase: 'done', level: 'info', message: `「${site.name}」这一站看完了，换下一站` });
              break;
            }
            forceNavigate = true; // 下轮强制走导航+探测（repick 出的新页必须过风控/登录检查）
            continue;
          }
          this.siteTried(site.id).add(actualClean);
          // 检查点：详情页阶段开始（T-F4-002）——读取完成后翻 done，空页/失败翻 failed
          this.markCkpt('detail-page', nextUrl, 'incomplete');
          const pageLogId = logPageLoaded(this.sessionId ?? '', site.id, nextUrl, '');
          const before = this.pool.size;

          // ===== reading（拟人滚动 + 全量摘要，T-08-028/029）=====
          this.state = 'reading';
          const digest = await this.readPage(wc, site, nextUrl);
          this.stats.pages += 1;
          this.sitePages += 1;
          if (!digest || digest.blocks.length === 0) {
            this.stats.emptyPages += 1;
            this.zeroGainStreak += 1;
          } else {
            const gain = this.pool.size - before;
            this.zeroGainStreak = gain > 0 ? 0 : this.zeroGainStreak + 1;
          }

          // ===== summarizing（AI 三段式，单页）=====
          this.state = 'summarizing';
          let relevance: 'relevant' | 'partial' | 'noise' | undefined;
          if (digest) {
            if (this.aiCfg) {
              // AI 摘要加 60s 超时：防 LLM 网络挂起卡死整个浏览循环
              const r = await withTimeout(summarizeBatch(this.aiCfg, [digest]), 60_000).catch(() => ({ results: [] }));
              const s = r.results[0]?.summary;
              if (s) {
                this.aiFailStreak = 0;
                try {
                  attachSummary(digest.digestId, s as unknown as Record<string, unknown>, {
                    model: this.aiCfg?.model,
                    promptVer: PROMPT_VER,
                  });
                } catch { /* 摘要挂载失败不影响浏览 */ }
                this.pageSummaries.push(s);
                relevance = s.relevance;
                emitEvent({ phase: 'ai', level: s.relevance === 'noise' ? 'info' : 'success', message: `「${site.name}」${s.saw}｜${s.summary}` });
              } else {
                // 人工介入阈值（T-F4-004，ADR-0013）：连续 5 次失败 → 降级 local 模式 + 播报
                this.aiFailStreak += 1;
                if (this.aiFailStreak >= 5) {
                  this.aiCfg = null;
                  emitEvent({ phase: 'ai', level: 'warn', message: 'AI 摘要连续 5 次失败，已降级为本地摘要模式（本会话不再调用 AI）' });
                } else {
                  emitEvent({ phase: 'ai', level: 'warn', message: `AI 摘要失败（连续第 ${this.aiFailStreak} 次），本页跳过摘要继续浏览` });
                }
              }
            }
            logSummarized(this.sessionId ?? '', site.id, digest.url, digest.digestId, relevance ?? 'noise', digest.relevancePre);
          }

          // ===== 线索提炼（弱关联入库：noise 放弃 / partial 低置信）=====
          if (digest) {
            this.state = 'linking';
            this.ingestPage(digest, site, relevance);
            this.markCkpt('detail-page', nextUrl, 'done');
          } else {
            this.markCkpt('detail-page', nextUrl, 'failed', undefined, 'empty-page');
          }

          // ===== linking（挑下一页：同源链接 → 人类路径搜索 → URL 兜底）=====
          this.state = 'linking';
          const next = await this.pickNextUrl(wc, site, digest);
          skipNextNavigate = next.navigated;
          nextUrl = next.navigated ? (wc.getURL() || null) : next.url;
          if (this.zeroGainStreak >= 3) {
            // 活锁防护（T-08-050/052）：连续 3 页零收益换站
            emitEvent({ phase: 'done', level: 'warn', message: `「${site.name}」连续 3 页无新内容，换下一站` });
            nextUrl = null;
          }
        }

        // ===== 每站收尾 =====
        if (this.sitePages >= this.config.perSitePages) {
          logSkippedBudget(this.sessionId ?? '', site.id, site.homepage, `每站页数上限 ${this.config.perSitePages}`);
        }
        this.persistRuntime();
        if (this.afterSiteHook) {
          await this.afterSiteHook(this.siteCursor, this);
        }
        await this.nextSite('site-done');
      }

      this.state = 'closing';
      } finally {
      const status = this.stopRequested ? 'stopped' : 'finished';
      // 会话总览（R7）
      if (this.aiCfg && this.pageSummaries.length > 0) {
        const overview = await summarizeSessionOverview(this.aiCfg, this.pageSummaries);
        if (overview) {
          emitEvent({ phase: 'ai', level: 'info', message: `会话总览：${overview.saw}｜${overview.summary}` });
        }
      }
      logSessionEnd(this.sessionId ?? '', status, { ...this.stats });
      emitEvent({
        phase: 'done',
        level: this.stats.leads > 0 ? 'success' : 'info',
        message: `巡航结束（${status}）：${this.stats.pages} 页 / ${this.stats.digests} 摘要 / ${this.stats.leads} 线索（登录墙 ${this.stats.loginWalls}、冷却 ${this.stats.cooldowns}）`,
      });
      this.state = 'idle';
      this.lastSummaryText = this.status();
      }
      }

  /* ---------- 导航与探测 ---------- */

  /** 等渲染完成（浏览节奏调整）：页面没渲染完不解析——readyState 轮询，超时兜底放行 */
  private async waitRendered(wc: EngineWc, timeoutMs = 12_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (this.stopRequested || this.paused) return;
      try {
        const rs = (await withTimeout(wc.executeJavaScript('document.readyState'), 2000)) as unknown;
        if (rs === 'complete') return;
      } catch { /* 页面跳转中，继续等 */ }
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  /**
   * 导航并等渲染完成；返回 false = 加载/渲染失败（调用方快速计入零收益，不在灰页停留）。
   * T-F4-004（ADR-0013）：错误按 retry-policy 三档分类——retryable 指数退避重试（≤3 次，
   * 每次失败 attempts 记入检查点），fatal 不重试直接失败，暂停/停止即时退出。
   */
  private async navigateWc(wc: EngineWc, url: string, _site: B2bSite): Promise<boolean> {
    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      if (this.stopRequested) return false;
      try {
        // loadURL 本身无超时——对不响应的站点会无限挂起（卡死引擎），20s 强制超时
        await withTimeout(wc.loadURL(url), 20_000);
      } catch (e) {
        // 不吞错误：导航失败的原因必须可见（防高速空转跳站无诊断线索）
        const msg = (e as Error)?.message?.slice(0, 100) ?? 'unknown';
        this.lastNavError = msg;
        if (classifyCruiseError(e) === 'fatal') {
          this.markCkpt('detail-page', url, 'failed', undefined, `nav-fatal: ${msg}`);
          return false;
        }
        this.markCkpt('detail-page', url, 'failed', undefined, `nav-retry-${attempt}: ${msg}`);
        if (attempt >= MAX_RETRY_ATTEMPTS) return false;
        // 指数退避（nap 可被暂停/停止立即打断）
        await this.nap(backoffMs(attempt));
        if (this.stopRequested || this.paused) return false;
        continue;
      }
      await this.waitRendered(wc);
      // 渲染完成后的短拟人静默（节奏永远慢于真人）
      await this.nap(600 + Math.floor(Math.random() * 800));
      return true;
    }
    return false;
  }

  private async probePage(wc: EngineWc): Promise<{ risk: boolean; url?: string; text?: string; hasModal?: boolean }> {
    try {
      const probe = (await withTimeout(wc.executeJavaScript(LOGIN_PROBE_SCRIPT), 5000)) as
        | { url?: string; text?: string; hasModal?: boolean }
        | null;
      if (!probe) return { risk: false };
      const risk = RISK_TEXT_RE.test(probe.text ?? '') || RISK_URL_RE.test(probe.url ?? '');
      return { risk, url: probe.url, text: probe.text, hasModal: probe.hasModal };
    } catch {
      return { risk: false };
    }
  }

  private async readPage(wc: EngineWc, site: B2bSite, pageUrl: string): Promise<PageDigest | null> {
    const icp = b2bIcpGet();
    const keywords = (icp?.keywords ?? []).filter(Boolean);
    // 拟人滚动 2-3 轮（T-09-003..006：变速曲线 + 对数正态停顿 + 视频长停顿）
    const { behavior, rand } = behaviorFor(site.type);
    const rounds = 2 + (rand() < 0.5 ? 1 : 0);
    let lastRaw: GuestTextV2 | null = null;
    for (let r = 0; r < rounds; r++) {
      if (this.stopRequested || this.paused) break;
      const { script, videoPause } = buildScrollScript(behavior, rand, `${site.id}-${r}`);
      try {
        const out = (await withTimeout(wc.executeJavaScript(script), 4000)) as { videoPause?: boolean; longMs?: number } | null;
        if (videoPause || out?.videoPause) {
          // 视频长停顿钳制 15s（T-09-006 设计是"看一会就走"——页面视频实际时长可能长达数分钟，
          // 不钳制会让引擎在 1688/抖音瀑布流上"看视频"卡几分钟，表现为卡死）
          await this.nap(Math.min(out?.longMs ?? behavior.longPauseMinMs, 15_000));
        } else {
          await this.nap(lognormalPause(rand, behavior.pauseMuMs, behavior.pauseSigmaMs));
        }
      } catch { /* 滚动失败忽略 */ }
      if (this.stopRequested || this.paused) break;
      try {
        lastRaw = (await withTimeout(wc.executeJavaScript(GUEST_TEXT_SCRIPT_V2), 5000)) as GuestTextV2 | null;
      } catch { /* 取文失败下一轮再试 */ }
    }
    if (!lastRaw || !Array.isArray(lastRaw.blocks) || lastRaw.blocks.length === 0) return null;
    // 防串页：实际 URL 与目标页不同站（loadURL 后 DOM 残留/慢加载）→ 丢弃本次读取
    const actualNow = wc.getURL() || '';
    if (pageUrl && !this.sameSite(actualNow, pageUrl)) {
      return null;
    }
    const digest = buildPageDigest({
      url: pageUrl,
      title: lastRaw.title,
      headings: lastRaw.headings,
      blocks: lastRaw.blocks,
      lists: lastRaw.lists,
      comments: lastRaw.comments,
      keywords,
      siteKey: siteKeyOf(pageUrl),
    });
    // T-16-001：digest 落库（日志详情/线索溯源的数据底座）——用落库 id 回填，保证日志引用一致
    // 检查点：digest-saved 阶段（T-F4-002）——必须先于 leads-ingested 的 done（ADR-0012 顺序）
    this.markCkpt('digest-saved', pageUrl, 'incomplete');
    try {
      digest.digestId = saveDigest({
        url: digest.url,
        title: digest.title,
        headings: digest.headings,
        blocks: digest.blocks,
        entities: digest.entities,
        keywordsHit: digest.keywordsHit,
        relevancePre: digest.relevancePre,
      });
      this.markCkpt('digest-saved', pageUrl, 'done', { digestId: digest.digestId });
    } catch (e) {
      this.markCkpt('digest-saved', pageUrl, 'failed', undefined, (e as Error)?.message ?? 'saveDigest failed');
    }
    const added = addDigestToPool(this.pool, digest);
    this.sessionDigests.push(digest);
    if (this.sessionDigests.length > 60) this.sessionDigests.shift();
    this.stats.digests += added;
    if (added > 0) {
      emitEvent({ phase: 'ai', level: 'info', message: `「${site.name}」摘要 +${added} 段（池 ${this.pool.size}）` });
    }
    return digest;
  }

  /** 弱关联入库（T-08-073）：noise 放弃 / partial 低置信夹取 / relevant 正常（R5） */
  private ingestPage(digest: PageDigest, site: B2bSite, aiRelevance: 'relevant' | 'partial' | 'noise' | undefined): void {
    const icp: B2bIcpRow | null = b2bIcpGet();
    if (!icp) return;
    const relevance: 'relevant' | 'partial' | 'noise' =
      aiRelevance ?? (digest.relevancePre >= 70 ? 'relevant' : digest.relevancePre >= 40 ? 'partial' : 'noise');
    if (relevance === 'noise') {
      this.markCkpt('leads-ingested', digest.url, 'done', { skipped: 'noise' });
      return; // T-07-005：放弃入库但摘要留日志
    }
    // T-16-008：结构化抽取优先（公司名/联系方式/信号 + 证据）；无候选退回旧通道（blocks 前 20 段）
    const leads = extractLeads({ url: digest.url, title: digest.title, blocks: digest.blocks });
    const entries = leads.length > 0
      ? leads.map((c) => ({
          title: [c.company && `【${c.company}】`, c.contacts.join(' '), c.signals.join('·'), c.evidence]
            .filter(Boolean).join(' ').slice(0, 200),
          url: c.url,
          company: c.company,
          region: c.region,
        }))
      : digest.blocks.slice(0, 20).map((b) => ({
          title: b,
          url: digest.url,
          company: (digest.entities?.companies ?? [])[0] ?? '',
          region: (digest.entities?.regions ?? [])[0] ?? '',
        }));
    const src = { type: site.type, url: site.homepage };
    const { rows } = buildCompanyRows(entries, src, icp, {
      mediaSoftFilter: site.type === 'media',
      relevance,
      relevanceScore: aiRelevance ? undefined : digest.relevancePre,
    });
    if (rows.length === 0) {
      this.markCkpt('leads-ingested', digest.url, 'done', { skipped: 'no-rows' });
      return;
    }
    this.markCkpt('leads-ingested', digest.url, 'incomplete', { relevance });
    try {
      const { created } = b2bCompanyUpsertBatch(rows);
      this.markCkpt('leads-ingested', digest.url, 'done', { created, relevance });
      this.stats.leads += created;
      if (created > 0) {
        emitEvent({ phase: 'ai', level: 'success', message: `「${site.name}」新增 ${created} 条线索（${relevance}）` });
      }
    } catch (e) {
      this.markCkpt('leads-ingested', digest.url, 'failed', undefined, (e as Error)?.message ?? 'upsert failed');
      /* 入库失败不阻断浏览 */
    }
  }

  /** 下一页：同源链接（ICP 打分）→ 人类路径搜索填词（T-09-033）→ URL 构造兜底 */
  private async pickNextUrl(
    wc: EngineWc, site: B2bSite, _digest: PageDigest | null
  ): Promise<{ url: string | null; navigated: boolean }> {
    const links: Array<{ label: string; href: string; context?: string }> = [];
    try {
      const raw = (await withTimeout(wc.executeJavaScript(GUEST_LINKS_SCRIPT_V2), 5000)) as typeof links | null;
      if (Array.isArray(raw)) links.push(...raw);
      this.pendingLinksCache = links; // 供 collectItems 消费（当前页链接快照）
    } catch { /* 链接提取失败走搜索兜底 */ }
    const tried = this.siteTried(site.id);
    const icp = b2bIcpGet();
    const keywords = (icp?.keywords ?? []).filter(Boolean);
    const curUrl = wc.getURL() || '';
    const isResults = /[?&](wd|q|key|keywords|query)=|\/search(\/|\?|$)/i.test(curUrl);

    // ① 详情队列优先：结果页已收集的 items 逐个进详情（内容 + 评论）
    if (this.pendingDetails.length > 0) {
      return { url: this.pendingDetails.shift()!, navigated: false };
    }

    /** 结果页/当前页收集 items 入队（详情路径素材），返回第一个详情 URL */
    const collectItems = (): string | null => {
      const links: Array<{ label: string; href: string; context?: string }> = [];
      try {
        // links 已由调用方传入则复用，否则提取
        links.push(...(this.pendingLinksCache ?? []));
      } catch { /* ignore */ }
      const items = links
        .filter((l) => !tried.has(this.cleanUrl(l.href)) && this.sameSite(l.href, site.homepage))
        .map((l) => {
          let s = 0;
          if (keywords.some((k) => k && (l.label.includes(k) || (l.context ?? '').includes(k)))) s += 3;
          if (/(招聘|采购|招标|供应|招商|供应商|经销商|案例|产品|详情|内容|帖子|视频)/.test(l.label)) s += 2;
          return { href: l.href, s };
        })
        .sort((a, b) => b.s - a.s)
        .slice(0, Math.max(1, this.config.detailsPerKeyword));
      if (items.length === 0) return null;
      // 注意：此处不登记 tried——URL 统一由页循环读页前登记（提前登记会让回环检查误判）
      this.pendingDetails = items.slice(1).map((it) => it.href);
      emitEvent({ phase: 'navigate', level: 'info', message: `「${site.name}」找到 ${items.length} 条候选，逐条查看详情` });
      return items[0].href;
    };

    // ② 结果页语境：先收 items 进详情队列
    if (isResults) {
      const first = collectItems();
      if (first) {
        this.deadKeywordStreak = 0;
        // 检查点：结果页候选收集完成（T-F4-002/003）——payload 存详情队列快照（恢复时重建 pendingDetails）
        this.markCkpt('result-page', curUrl, 'done', { details: [...this.pendingDetails] });
        return { url: first, navigated: false };
      }
      // 路径自愈：该关键词无结果 → 记入死词（下次会话直接跳过），换下一个词
      if (this.currentKw) {
        this.markCkpt('keyword-search', this.lastSearchUrl ?? `search://${site.id}/${this.currentKw}`, 'failed', { keyword: this.currentKw }, 'no-results');
        const dead = new Set(this.pathK.deadKeywords ?? []);
        dead.add(this.currentKw);
        this.pathK.deadKeywords = [...dead];
        this.deadKeywordStreak += 1;
        // 未登录也可能只是词不匹配：首词无结果换词再试，连续 2 词无结果才换站（用户决策 2026-09-28）
        emitEvent({ phase: 'navigate', level: 'warn', message: `「${site.name}」搜索「${this.currentKw}」无结果，换关键词（已记住）` });
        if (this.deadKeywordStreak >= 2) {
          emitEvent({ phase: 'navigate', level: 'warn', message: `「${site.name}」搜索连续无结果，换下一站` });
          return { url: null, navigated: false };
        }
      }
    }

    // ③ 搜索优先：按 ICP 关键词逐词搜索（人类路径 → URL 构造兜底）
    if (this.config.allowSearchFill && keywords.length > 0) {
      const tpl = SEARCH_TEMPLATES[siteKeyOf(site.homepage)];
      const used0 = this.keywordsUsedBySite.get(site.id) ?? 0;
      const budget = Math.min(this.config.searchKeywordsPerSite, keywords.length);
      for (let i = used0; i < budget; i++) {
        const kw = keywords[i];
        if (!kw) break;
        // 路径自愈：已证实无结果的词直接跳过（不占预算）
        if (this.pathK.deadKeywords?.includes(kw)) continue;
        this.currentKw = kw;
        const tplUrl = tpl ? this.cleanUrl(tpl(kw)) : null;
        if (tplUrl && tried.has(tplUrl)) continue; // 该词的结果页已看过 → 换词
        this.keywordsUsedBySite.set(site.id, i + 1);
        // 检查点：搜索词阶段开始（T-F4-002）——fill/URL 直达成功翻 done，结果 0 条翻 failed（死词）
        const searchUrl = tplUrl ?? `search://${site.id}/${kw}`;
        this.lastSearchUrl = searchUrl;
        this.markCkpt('keyword-search', searchUrl, 'incomplete', { keyword: kw });
        // 路径自愈：fill 连续失败 2 次的站改用网址直达（经验记住，下次直接 URL）
        if (this.pathK.searchMode !== 'url') {
          const { behavior, rand } = behaviorFor(site.type);
          try {
            const fill = (await withTimeout(wc.executeJavaScript(buildSearchFillScript(kw, behavior, rand)), 8000)) as
              | { ok: boolean; reason?: string }
              | null;
            if (fill?.ok) {
              this.fillFailStreak = 0;
              this.markCkpt('keyword-search', searchUrl, 'done', { keyword: kw, mode: 'fill' });
              emitEvent({ phase: 'navigate', level: 'info', message: `「${site.name}」搜索「${kw}」（逐字输入）` });
              await this.waitRendered(wc, 8000); // 等结果页渲染完成再解析
              await this.nap(800 + Math.floor(Math.random() * 800));
              if (this.cleanUrl(wc.getURL() || '')) {
                return { url: wc.getURL() || null, navigated: true };
              }
              continue;
            }
          } catch { /* 填词失败 → 计数降级 */ }
          this.fillFailStreak += 1;
          if (this.fillFailStreak >= 2) {
            this.pathK.searchMode = 'url';
            emitEvent({ phase: 'navigate', level: 'warn', message: `「${site.name}」搜索框填充不可用，本站改用网址直达（已记住）` });
          }
        }
        if (tplUrl) {
          emitEvent({ phase: 'navigate', level: 'info', message: `「${site.name}」搜索「${kw}」` });
          this.markCkpt('keyword-search', tplUrl, 'done', { keyword: kw, mode: 'url' });
          return { url: tpl(kw), navigated: false };
        }
      }
    }

    // ④ 首页兜底：搜索不可用（无模板/预算尽）时按当前页 items 深浏览
    if (!isResults) {
      const first = collectItems();
      if (first) return { url: first, navigated: false };
    }

    return { url: null, navigated: false };
  }

  private originOf(url: string): string {
    try { return new URL(url).origin; } catch { return ''; }
  }

  /** 同站判定（跨子域互通）：s.1688.com 与 www.1688.com 属同一站 */
  private sameSite(a: string, b: string): boolean {
    try {
      const h1 = new URL(a).hostname;
      const h2 = new URL(b).hostname;
      return h1 === h2 || h1.endsWith('.' + h2) || h2.endsWith('.' + h1);
    } catch { return false; }
  }

  /** URL 归一（回环判定基线）：去 hash、去尾斜杠——fill 后的实际 URL 与模板构造 URL 同页不同串时判等 */
  private cleanUrl(url: string): string {
    try {
      const u = new URL(url);
      return `${u.origin}${u.pathname.replace(/\/+$/, '')}${u.search}`;
    } catch { return url.split('#')[0]; }
  }

  /** 登录墙柔性路由（T-08-033/034：publicPaths → 换站 → 全墙收尾） */
  private async rerouteOnWall(site: B2bSite): Promise<void> {
    this.state = 'rerouting';
    const decision = routeOnLoginWall(this.asLoginRef(site), { triedUrls: this.siteTried(site.id) });
    if (decision.kind === 'publicPaths') {
      for (const u of decision.urls) this.siteTried(site.id).add(this.cleanUrl(u));
      logRerouted(this.sessionId ?? '', site.id, site.homepage, decision.urls[0], 'wall→publicPaths');
      emitEvent({ phase: 'error', level: 'warn', message: wallEventMessage(site, decision) });
      this.stats.reroutes += 1;
      // 公共页当作下一页在本站继续（回主循环由 pickNext 逻辑自然接手）
      this.siteCursor -= 0; // 保持当前站
      const wc = this.getWc();
      if (wc) {
        await this.navigateWc(wc, decision.urls[0], site);
        const probe = await this.probePage(wc);
        if (!probe.risk) {
          const digest = await this.readPage(wc, site, decision.urls[0]);
          this.stats.pages += 1;
          if (digest) {
            logSummarized(this.sessionId ?? '', site.id, digest.url, digest.digestId, 'partial', digest.relevancePre);
            this.ingestPage(digest, site, undefined);
          }
        }
      }
      await this.nextSite('after-public');
      return;
    }
    emitEvent({ phase: 'error', level: 'warn', message: wallEventMessage(site, decision) });
    await this.nextSite(decision.kind === 'nextSite' ? 'wall→nextSite' : 'finish');
  }

  /** 路径经验持久化（换站时落库，下次会话消费） */
  private persistPathKnowledge(): void {
    const site = this.queue[this.siteCursor];
    if (!site) return;
    try {
      b2bMetaSet(pathKeyOf(site.id), JSON.stringify({ ...this.pathK, updatedAt: new Date().toISOString() }));
    } catch { /* 经验写入失败不影响浏览 */ }
  }

  /** 换站（T-08-008/009）：游标推进 + 全墙判定 */
  private async nextSite(reason: string): Promise<void> {
    this.persistPathKnowledge();
    this.deadKeywordStreak = 0;
    this.siteCursor += 1;
    this.pendingDetails = []; // 换站清详情队列（路径只在本站内）
    this.lastSearchUrl = null; // 换站清搜索定位（检查点按站隔离）
    this.persistRuntime();
    if (reason.startsWith('wall') || reason === 'risk') {
      if (!hasNextSite(this.queue.slice(this.siteCursor))) {
        // 全墙/全冷却：优雅收尾
        this.stopRequested = true;
        emitEvent({ phase: 'done', level: 'warn', message: '站点池全部不可看（登录墙/风控/频次），本次浏览到此结束' });
      }
    }
  }
}

async function withTimeout<T>(p: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('page call timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ---------- 单例 + IPC 门面 ---------- */

export const engine = new CruiseEngine();

export function cruiseStart(input: EngineStartInput): Promise<B2bCruiseSession> {
  return engine.start(input);
}

export function cruisePause(): B2bCruiseSession | null {
  return engine.pause();
}

export function cruiseResume(): B2bCruiseSession | null {
  return engine.resume();
}

/** 恢复显式决策（T-F4-005，ADR-0014）：continue / restart-incomplete / terminate */
export function cruiseRecover(mode: B2bRecoveryMode, webContentsId?: number): Promise<B2bCruiseSession | null> {
  return engine.recover(mode, webContentsId);
}

export function cruiseStop(): B2bCruiseSession | null {
  return engine.stop();
}

export function cruiseStatus(): B2bCruiseSession | null {
  return engine.status();
}

export function cruiseLoginStates(): Array<{ siteId: string; state: B2bLoginState; checkedAt: string }> {
  // 站点级登录态批量探测需要打开页面，随站点适配器联调（WP-10）；当前返回冷却态
  const out: Array<{ siteId: string; state: B2bLoginState; checkedAt: string }> = [];
  for (const s of siteListAll().filter((x) => x.enabled)) {
    if (isInCooldown(s.id)) out.push({ siteId: s.id, state: 'cooldown', checkedAt: new Date().toISOString() });
  }
  return out;
}
