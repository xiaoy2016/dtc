/**
 * B2B V3 桩服务（WP-01 T-01-031 骨架）。
 *
 * 策略：查询类返回空集合（UI 可安全渲染）；写入/控制类做参数校验后抛
 * 「未实装」明确错误——绝不返回假数据写穿，实装进度：
 *   - 网站池 sites.*     → WP-02 实装（b2b_sites 表 + CRUD）
 *   - 浏览日志 blog.*    → WP-03 实装（b2b_browse_logs 表 + 写入点）
 *   - 巡航会话 session.* → WP-08 实装（CruiseEngine 状态机）
 */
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

/* ---------- 浏览日志（WP-03） ---------- */

export function blogList(query?: B2bBrowseLogQuery): { items: B2bBrowseLog[]; total: number } {
  void query;
  return { items: [], total: 0 };
}

export function blogDetail(id: string): {
  log: B2bBrowseLog;
  digest: PageDigest | null;
  summary: AiPageSummary | null;
} | null {
  if (!id) throw new Error('缺少日志 id');
  return null;
}

export function blogExport(opts: { format: 'json' | 'csv'; sessionId?: string; siteId?: string }): { path: string } {
  if (opts?.format !== 'json' && opts?.format !== 'csv') throw new Error('导出格式必须是 json 或 csv');
  throw NOT_IMPL('浏览日志导出（WP-03）');
}

export function blogPurge(retentionDays: number): { removed: number } {
  if (!Number.isFinite(retentionDays) || retentionDays < 1) throw new Error('留存天数必须 ≥1');
  return { removed: 0 };
}

export function blogStats(_query?: { siteId?: string }): { actionCounts: Record<string, number>; total: number } {
  return { actionCounts: {}, total: 0 };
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
  return null;
}

export function sessionLoginStates(): Array<{ siteId: string; state: B2bLoginState; checkedAt: string }> {
  return [];
}
