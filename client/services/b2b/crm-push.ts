/**
 * B端获客 —— ⑥ 整理入表：写 CRM（leads）+ 跟进任务（自 b2b.ts 纯机械拆分，逻辑零变更）。
 */
import {
  b2bCompanyList,
  b2bCompanyGetById,
  b2bCompanySetStatus,
  b2bCompanySetStatusBatch,
  type B2bCompanyRow,
} from '../sqlite';
import { leadDedupGate, candidateFromLeadInsert } from '../db/lead-gate';
import type { B2bSourceType } from '../../shared/contract';
import { SIGNAL_LABELS } from './collect';
import { uid } from './shared';

const SOURCE_LABELS: Record<B2bSourceType, string> = {
  bid: '招投标',
  recruit: '招聘',
  gongshang: '工商',
  b2b: 'B2B',
  media: '社媒/搜索',
};

/**
 * ⑥ 入表：达到阈值的新线索写入 CRM，≥8 分自动生成 3 天后跟进任务。
 * FR-E9：统一过 leadDedupGate —— 命中复核队列/自动合并的企业同样标记 Imported（不回流），
 * 但不计入 pushed；deduped 汇总进队列或已合并的条数。
 */
export function b2bPushToCrm(minScore: number): { pushed: number; deduped: number } {
  const companies = b2bCompanyList({ minScore: Math.max(1, Math.min(10, minScore)), status: 'New' });
  if (companies.length === 0) return { pushed: 0, deduped: 0 };
  const now = Date.now();
  let pushed = 0;
  let deduped = 0;
  for (const c of companies) {
    const row = buildCrmRow(c, now);
    const result = leadDedupGate({
      row,
      // 检测候选带上企业地区（LeadInsert 无 region 列，地区在 b2b 池行上）
      candidate: { ...candidateFromLeadInsert(row), region: c.region },
      website: c.website,
    });
    if (result.action === 'insert') pushed += 1;
    else deduped += 1;
  }
  b2bCompanySetStatusBatch(companies.map((c) => c.id), 'Imported');
  return { pushed, deduped };
}

/** ⑥ 单条入表（线索池行内按钮），精确推送指定企业，不受阈值影响 */
export function b2bPushOne(id: string): { pushed: number; deduped: number } {
  const c = b2bCompanyGetById(id);
  if (!c || c.status !== 'New') return { pushed: 0, deduped: 0 };
  const row = buildCrmRow(c, Date.now());
  const result = leadDedupGate({
    row,
    candidate: { ...candidateFromLeadInsert(row), region: c.region },
    website: c.website,
  });
  b2bCompanySetStatus(id, 'Imported');
  return result.action === 'insert' ? { pushed: 1, deduped: 0 } : { pushed: 0, deduped: 1 };
}

/** 企业 → CRM leads 行（评分→等级映射；≥8 分生成 3 天后跟进任务） */
function buildCrmRow(
  c: B2bCompanyRow,
  now: number
): {
  id: string;
  name: string;
  phone: string;
  source: string;
  grade: 'A' | 'B' | 'C';
  demand: string;
  status: 'Following';
  nextFollowUp: string;
  initialScore: number;
  suggestedReply: string;
  fromCaptureId: string;
} {
  const signalLabels = c.signals.map((s) => SIGNAL_LABELS[s] ?? s).join('/');
  const relevanceLabel = c.relevance === 'partial' ? '低置信' : c.relevance === 'relevant' ? 'AI 相关' : '—';
  return {
    id: uid('b2b'),
    name: c.name,
    phone: '',
    source: 'B2B',
    grade: c.score >= 8 ? 'A' : c.score >= 6 ? 'B' : 'C',
    demand: `【B端】信号：${signalLabels || '—'}｜来源：${SOURCE_LABELS[c.source]}｜${c.region || '区域未知'}｜相关度：${relevanceLabel}`,
    status: 'Following',
    nextFollowUp: c.score >= 8 ? new Date(now + 3 * 864e5 + 8 * 36e5).toISOString().slice(0, 10) : '',
    initialScore: c.score * 10,
    suggestedReply: '',
    fromCaptureId: c.id,
  };
}
