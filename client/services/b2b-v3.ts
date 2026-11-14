/**
 * B2B V3 桩服务（WP-01 T-01-031 骨架）。
 *
 * 策略：查询类返回空集合（UI 可安全渲染）；写入/控制类做参数校验后抛
 * 「未实装」明确错误——绝不返回假数据写穿，实装进度：
 *   - 网站池 sites.*     → WP-02 实装（b2b_sites 表 + CRUD）
 *   - 浏览日志 blog.*    → WP-03 实装（b2b_browse_logs 表 + 写入点）
 *   - 巡航会话 session.* → WP-08 实装（CruiseEngine 状态机）
 */
import { dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type {
  AiPageSummary,
  B2bBrowseLog,
  B2bBrowseLogQuery,
  B2bCruiseConfig,
  B2bCruiseAiConfig,
  B2bCruiseSession,
  B2bLoginState,
  B2bRecoveryItem,
  B2bRecoveryMode,
  B2bSite,
  PageDigest,
  LLMProviderId,
} from '../shared/contract';
import {
  siteListAll,
  siteSave,
  siteRemoveById,
  siteToggle,
  siteEnsureDefaults,
} from './b2b-sites';
import {
  cruiseStart,
  cruisePause,
  cruiseResume,
  cruiseRecover,
  cruiseStop,
  cruiseStatus,
  cruiseLoginStates,
} from './b2b/cruise-engine';
import { isInCooldown } from './b2b-login';
import { b2bCkptListBySession, b2bDigestGet } from './sqlite';
import { secureRead } from './secure-store';
import { SECURE_KEY } from '../shared/secure-keys';
import { summarizePage, PROMPT_VER } from './b2b/ai-summarizer';
import { DIGEST_RULE_VER, attachSummary, logSummarized } from './browse-logger';
import { recordAudit } from './db/audit';
import {
  queryLogs,
  getLogDetail,
  purgeOldLogs,
  logStats,
  listSessions,
  setLogFeedback,
} from './browse-logger';

const NOT_IMPL = (cap: string) => new Error(`B2B V3「${cap}」尚未实装（见 doc6 任务清单）`);
void NOT_IMPL; // 残余桩（blog 导出以外均已实装；保留工具函数）

/* ---------- 网站池（WP-02 已实装） ---------- */

export function sitesList(): B2bSite[] {
  return siteListAll();
}

export function sitesUpsert(site: B2bSite): B2bSite {
  return siteSave(site);
}

export function sitesRemove(id: string): void {
  siteRemoveById(id);
}

export function sitesToggle(id: string, enabled: boolean): B2bSite {
  return siteToggle(id, enabled);
}

export function sitesEnsureDefaults(): B2bSite[] {
  return siteEnsureDefaults();
}

/* ---------- 浏览日志（WP-03 已实装：查询/清理/统计/导出；会话控制仍为 WP-08 桩） ---------- */

export function blogList(query?: B2bBrowseLogQuery): { items: B2bBrowseLog[]; total: number } {
  const { items, total } = queryLogs({
    sessionId: query?.sessionId,
    siteId: query?.siteId,
    action: query?.action,
    dateFrom: query?.dateFrom,
    dateTo: query?.dateTo,
    limit: query?.limit,
    offset: query?.offset,
  });
  return { items: items as unknown as B2bBrowseLog[], total };
}

export function blogDetail(id: string): {
  log: B2bBrowseLog;
  digest: PageDigest | null;
  summary: AiPageSummary | null;
} | null {
  if (!id) throw new Error('缺少日志 id');
  const detail = getLogDetail(id);
  if (!detail) return null;
  const digestRow = detail.digest;
  const digest: PageDigest | null = digestRow
    ? {
        digestId: digestRow.id,
        url: digestRow.url,
        title: digestRow.title,
        headings: digestRow.headings,
        blocks: digestRow.blocks,
        entities: {
          companies: digestRow.entities.companies ?? [],
          regions: digestRow.entities.regions ?? [],
          dates: digestRow.entities.dates ?? [],
          amounts: digestRow.entities.amounts ?? [],
        },
        keywordsHit: digestRow.keywordsHit,
        relevancePre: digestRow.relevancePre,
        createdAt: digestRow.createdAt,
      }
    : null;
  const summary = (digestRow?.summary as unknown as AiPageSummary | undefined) ?? null;
  return { log: detail.log as unknown as B2bBrowseLog, digest, summary };
}

export async function blogExport(opts: { format: 'json' | 'csv'; sessionId?: string; siteId?: string }): Promise<{ path: string }> {
  if (opts?.format !== 'json' && opts?.format !== 'csv') throw new Error('导出格式必须是 json 或 csv');
  const { items } = queryLogs({ sessionId: opts.sessionId, siteId: opts.siteId, limit: 500 });
  return exportLogsToFileDialog(items as unknown as Array<Record<string, unknown>>, opts.format);
}

export function blogPurge(retentionDays: number): { removed: number } {
  if (!Number.isFinite(retentionDays) || retentionDays < 1) throw new Error('留存天数必须 ≥1');
  return { removed: purgeOldLogs(retentionDays) };
}

export function blogStats(_query?: { siteId?: string }): { actionCounts: Record<string, number>; total: number } {
  return logStats(_query?.siteId);
}

/** T-07-010：用户反馈（相关/不相关）写浏览日志 */
export function blogFeedback(id: string, feedback: 'up' | 'down' | null): void {
  if (!id) throw new Error('缺少日志 id');
  if (feedback !== 'up' && feedback !== 'down' && feedback !== null) {
    throw new Error('feedback 必须是 up / down / null');
  }
  setLogFeedback(id, feedback);
}

/**
 * digest 单阶段重算（T-07-006，ADR-0017）：派生摘要可由原始内容重建——
 * 凭 digest 内保留的 blocks（DOM 提取，180 天原始期 > 90 天派生期保证可重算窗口）
 * 重新生成三段式摘要，同 id UPSERT（不新建 digest 行），追加一条 summarized 流水。
 */
export async function digestRecompute(
  digestId: string,
  ai: B2bCruiseAiConfig
): Promise<{ summary: AiPageSummary; processVersion: { model?: string; promptVer?: string; ruleVer?: string } }> {
  if (!digestId) throw new Error('缺少 digest id');
  if (!ai?.model) throw new Error('缺少 AI 模型配置');
  const row = b2bDigestGet(digestId);
  if (!row) throw new Error('digest 不存在或已清理');
  if (!row.blocks || row.blocks.length === 0) {
    throw new Error('原始内容（blocks）缺失，超出可重算窗口——原始数据保留 180 天，派生数据 90 天');
  }
  const apiKey = await secureRead(SECURE_KEY.aiApiKey);
  if (!apiKey) throw new Error('未配置 AI Key，无法重算摘要');

  const digest: PageDigest = {
    digestId: row.id,
    url: row.url,
    title: row.title,
    headings: row.headings,
    blocks: row.blocks,
    entities: {
      companies: row.entities.companies ?? [],
      regions: row.entities.regions ?? [],
      dates: row.entities.dates ?? [],
      amounts: row.entities.amounts ?? [],
    },
    keywordsHit: row.keywordsHit,
    relevancePre: row.relevancePre,
    createdAt: row.createdAt,
  };

  const r = await summarizePage(
    { provider: ai.provider as LLMProviderId, model: ai.model, baseUrl: ai.baseUrl, apiKey },
    digest
  );
  if (!r.summary) {
    throw new Error(`重算失败（${r.reason ?? 'unknown'}）：可稍后重试`);
  }

  const meta = { model: ai.model, promptVer: PROMPT_VER };
  attachSummary(digestId, r.summary as unknown as Record<string, unknown>, meta);
  // 重算流水：action='summarized'，session/site 置空（非巡航场景，手动触发）
  logSummarized('', '', row.url, digestId, r.summary.relevance, r.summary.relevanceScore);
  // 审计（ADR-0018）：派生数据重建属写操作，记前后摘要（不记录 API Key / 原文）
  recordAudit({
    action: 'update',
    entityType: 'digest',
    entityId: digestId,
    afterSummary: {
      recompute: true,
      model: ai.model,
      promptVer: PROMPT_VER,
      ruleVer: row.processVersion?.ruleVer ?? DIGEST_RULE_VER,
      relevance: r.summary.relevance,
      relevanceScore: r.summary.relevanceScore,
    },
  });

  return {
    summary: r.summary,
    processVersion: { ...meta, ruleVer: row.processVersion?.ruleVer ?? DIGEST_RULE_VER },
  };
}

/* ---------- 巡航会话（WP-08 已实装：引擎单例） ---------- */

export async function sessionStart(input?: {
  config?: B2bCruiseSession['budgets'];
  siteIds?: string[];
  webContentsId?: number;
  ai?: { provider: 'openai' | 'deepseek' | 'custom'; model: string; baseUrl?: string };
}): Promise<B2bCruiseSession> {
  return cruiseStart({
    config: input?.config,
    siteIds: input?.siteIds,
    webContentsId: input?.webContentsId,
    ai: input?.ai,
  });
}

export function sessionPause(): B2bCruiseSession | null {
  return cruisePause();
}

export function sessionResume(): B2bCruiseSession | null {
  return cruiseResume();
}

export function sessionStop(): B2bCruiseSession | null {
  return cruiseStop();
}

export function sessionStatus(): B2bCruiseSession | null {
  return cruiseStatus();
}

export function sessionLoginStates(): Array<{ siteId: string; state: B2bLoginState; checkedAt: string }> {
  return cruiseLoginStates();
}

/* ---------- 巡航恢复决策（T-F4-005，ADR-0014：恢复是用户显式决策） ---------- */

/** 可恢复会话清单（interrupted/paused 残留）+ 检查点节点统计 + 红线判定 */
export function recoveryList(): B2bRecoveryItem[] {
  return listSessions(10)
    .filter((s) => s.status === 'interrupted' || s.status === 'paused')
    .map((s) => {
      const ckpts = b2bCkptListBySession(s.id);
      const statMap = new Map<string, { done: number; incomplete: number; failed: number }>();
      let pendingCount = 0;
      for (const c of ckpts) {
        const st = statMap.get(c.stage) ?? { done: 0, incomplete: 0, failed: 0 };
        st[c.status] += 1;
        statMap.set(c.stage, st);
        if (c.status !== 'done') pendingCount += 1;
      }
      // 红线（ADR-0014）：队列站点仍在风控冷却（登录态探测未通过）→「继续」选项不提供
      const cooling = s.siteQueue.filter((id) => isInCooldown(id));
      const stats = s.stats ?? {};
      return {
        session: {
          id: s.id,
          status: s.status,
          budgets: s.budgets as B2bCruiseConfig,
          siteQueue: s.siteQueue,
          currentSiteId: s.currentSiteId,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          stats: {
            pages: stats.pages ?? 0,
            digests: stats.digests ?? 0,
            leads: stats.leads ?? 0,
            loginWalls: stats.loginWalls ?? 0,
            reroutes: stats.reroutes ?? 0,
            cooldowns: stats.cooldowns ?? 0,
            skippedBudget: stats.skippedBudget ?? 0,
            emptyPages: stats.emptyPages ?? 0,
          },
        },
        nodes: [...statMap.entries()].map(([stage, st]) => ({ stage, ...st })),
        pendingCount,
        continueBlocked: cooling.length > 0,
        ...(cooling.length > 0
          ? { blockReason: `队列中 ${cooling.length} 个站点处于风控冷却（30 分钟），登录态探测未通过——可稍后重试或选择重跑/终止` }
          : {}),
      };
    });
}

/** 执行恢复决策（terminate 返回 null）；webContentsId 传浏览器列当前 webview（跨重启后引擎原地驱动） */
export function recoveryDecide(mode: B2bRecoveryMode, webContentsId?: number): Promise<B2bCruiseSession | null> {
  if (!['continue', 'restart-incomplete', 'terminate'].includes(mode)) {
    return Promise.reject(new Error(`未知恢复决策 mode：${String(mode)}`));
  }
  return cruiseRecover(mode, webContentsId);
}

/* ---------- 日志导出（T-03-041..044）：保存对话框 + 文件写入 ---------- */

function exportLogsToFileDialog(
  items: Array<Record<string, unknown>>,
  format: 'json' | 'csv'
): Promise<{ path: string }> {
  const ext = format === 'json' ? 'json' : 'csv';
  return dialog.showSaveDialog({
    title: '导出浏览日志',
    defaultPath: path.join(os.homedir(), `b2b-browse-logs.${ext}`),
    filters: [{ name: format.toUpperCase(), extensions: [ext] }],
  }).then((result) => {
    if (result.canceled || !result.filePath) return { path: '' };
    const content = format === 'json'
      ? JSON.stringify(items, null, 2)
      : toCsv(items);
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { path: result.filePath };
  });
}

function toCsv(items: Array<Record<string, unknown>>): string {
  if (items.length === 0) return '';
  const cols = ['id', 'sessionId', 'siteId', 'url', 'title', 'visitedAt', 'action', 'loginState', 'relevance', 'relevanceScore', 'extractCount', 'leadCount', 'reason'];
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = cols.join(',');
  const rows = items.map((it) => cols.map((c) => esc(it[c])).join(','));
  return [head, ...rows].join('\n');
}
