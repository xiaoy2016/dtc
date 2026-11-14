/**
 * B端获客 —— 线索池查询 / 忽略（自 b2b.ts 纯机械拆分，逻辑零变更）。
 */
import { b2bCompanyList, b2bCompanySetStatus, type B2bCompanyRow } from '../sqlite';
import type { B2bCompany } from '../../shared/contract';

function toContractCompany(r: B2bCompanyRow): B2bCompany {
  return {
    id: r.id,
    icpId: r.icpId,
    name: r.name,
    source: r.source,
    sourceUrl: r.sourceUrl,
    website: r.website,
    region: r.region,
    scale: r.scale,
    signals: r.signals,
    score: r.score,
    relevance: r.relevance,
    relevanceScore: r.relevanceScore,
    logId: r.logId,
    status: r.status,
    firstSeenAt: r.firstSeenAt,
    updatedAt: r.updatedAt,
  };
}

export function b2bCompanyListFiltered(query?: { minScore?: number; includePartial?: boolean }): B2bCompany[] {
  return b2bCompanyList(query).map(toContractCompany);
}

export function b2bCompanyIgnore(id: string): void {
  b2bCompanySetStatus(id, 'Ignored');
}
