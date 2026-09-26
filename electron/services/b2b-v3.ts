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
  B2bCruiseSession,
  B2bLoginState,
  B2bSite,
  PageDigest,
} from '../shared/contract';
import {
  siteListAll,
  siteSave,
  siteRemoveById,
  siteToggle,
  siteEnsureDefaults,
} from './b2b-sites';
import {
  queryLogs,
  getLogDetail,
  purgeOldLogs,
  logStats,
  listSessions,
  setLogFeedback,
} from './browse-logger';

const NOT_IMPL = (cap: string) => new Error(`B2B V3「${cap}」尚未实装（见 doc6 任务清单）`);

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

/* ---------- 巡航会话（WP-08） ---------- */

export function sessionStart(input?: { config?: unknown; siteIds?: string[] }): B2bCruiseSession {
  void input;
  throw NOT_IMPL('自主巡航引擎（WP-08）');
}

export function sessionPause(): B2bCruiseSession {
  throw NOT_IMPL('自主巡航引擎（WP-08）');
}

export function sessionResume(): B2bCruiseSession {
  throw NOT_IMPL('自主巡航引擎（WP-08）');
}

export function sessionStop(): B2bCruiseSession {
  throw NOT_IMPL('自主巡航引擎（WP-08）');
}

export function sessionStatus(): B2bCruiseSession | null {
  // WP-08 引擎前的占位语义：返回最近一次未结束的会话（无则 null）
  const [latest] = listSessions(1);
  if (latest && (latest.status === 'running' || latest.status === 'paused')) {
    return {
      id: latest.id,
      status: latest.status,
      budgets: latest.budgets as B2bCruiseSession['budgets'],
      siteQueue: latest.siteQueue,
      currentSiteId: latest.currentSiteId,
      startedAt: latest.startedAt,
      endedAt: latest.endedAt,
      stats: latest.stats as B2bCruiseSession['stats'],
    };
  }
  return null;
}

export function sessionLoginStates(): Array<{ siteId: string; state: B2bLoginState; checkedAt: string }> {
  return [];
}

/* ---------- 日志导出（T-03-041..044）：保存对话框 + 文件写入 ---------- */

function exportLogsToFileDialog(
  items: Array<Record<string, unknown>>,
  format: 'json' | 'csv'
): { path: string } {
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
