/**
 * 采集引擎 —— 全链溯源（zhike_trace：线索/数据 → 任务 → 规则版本 → 审计）
 *
 * 从 db.ts 切分（代码整理批次 2026-12-11）：溯源是跨表联查业务（leads/comment_leads/
 * capture_content/capture_run/rpa_audit_log + 采集四表），与纯 SQL 存取职责不同。
 * 依赖方向单向：trace.ts → db.ts（collectStore 行级查询），facade → trace.ts。
 *
 * 三个入口（三选一，且只能提供一个）：
 *   leadId     CRM 线索 id / 评论线索 id → comment_leads → dataset/capture_run → 任务链
 *   taskId     任务 → 规则版本 → 条目 → 数据集统计 → 审计
 *   datasetId  采集记录 → 任务 → 规则版本 → 审计
 */
import { getDb } from '../sqlite/connection';
import { parseFollowUpStrategy } from '../../shared/lead/followup-strategy';
import type { FollowUpStrategy } from '../../shared/contract/lead';
import {
  collectStore,
  type TaskRow,
  type TaskItemRow,
} from './db';

/** SQLite 类型沿用项目 any 约定（better-sqlite3 未装类型包） */
type Db = ReturnType<typeof getDb>;

/** 溯源入口：CRM 线索 id / 评论线索 id（leadId）、采集任务 id（taskId）、采集记录 id（datasetId）三选一 */
export interface TraceInput {
  leadId?: string;
  taskId?: string;
  datasetId?: string;
}

export interface TraceAuditRow {
  id: string;
  runId: string;
  at: string;
  event: string;
  platform: string;
  scriptVersion: string;
  detail: string;
}

/** 一条采集任务链：任务行 + 规则版本 + 条目明细 + 该任务入库记录数 */
export interface TraceChain {
  task: TaskRow;
  rule: { id: string; name: string; version: number; startUrls: string[]; updatedAt: string } | null;
  items: TaskItemRow[];
  datasetCount: number;
}

export interface TraceResult {
  entry: 'lead' | 'task' | 'dataset';
  found: boolean;
  /** 采集通道判定：extension-engine=扩展引擎（dataset 链）/ rpa-or-api=RPA·API 通道（capture_run 链）/ unknown */
  channel: 'extension-engine' | 'rpa-or-api' | 'unknown';
  note?: string;
  commentLeads: Array<{
    id: string; platform: string; contentRef: string; sourceType: string; authorName: string;
    commentText: string; stage: string; intentScore: number; importedLeadId: string | null;
    /** 行级 dataset 溯源（v16+，P14）：非空时 trace 精确回填该记录行 */
    datasetId: string | null;
    followUpStrategy?: FollowUpStrategy | null;
    firstSeenAt: string; lastSeenAt: string;
  }>;
  crmLead: { id: string; name: string; source: string; status: string; grade: string; createdAt: string } | null;
  /** 命中的采集记录（扩展通道：url 与评论线索 contentRef 同口径匹配） */
  datasetRows: Array<{ id: string; taskId: string; ruleId: string; url: string; record: Record<string, unknown>; capturedAt: string }>;
  /** 命中的采集作业（RPA/API 通道：capture_content.content_ref → capture_run） */
  captureRun: { id: string; platform: string; keywordSummary: string | null; status: string; collected: number; startedAt: string; finishedAt: string | null } | null;
  chains: TraceChain[];
  audit: TraceAuditRow[];
}

function auditByRunIds(runIds: string[]): TraceAuditRow[] {
  if (runIds.length === 0) return [];
  const d: Db = getDb();
  const uniq = [...new Set(runIds.filter(Boolean))];
  const placeholders = uniq.map(() => '?').join(', ');
  const rows = d.prepare(
    `SELECT * FROM rpa_audit_log WHERE run_id IN (${placeholders}) ORDER BY at ASC`,
  ).all(...uniq) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    runId: String(r.run_id),
    at: String(r.at),
    event: String(r.event),
    platform: String(r.platform ?? ''),
    scriptVersion: String(r.script_version ?? ''),
    detail: String(r.detail ?? ''),
  }));
}

function traceChainForTask(taskId: string): TraceChain | null {
  const task = collectStore.getTask(taskId);
  if (!task) return null;
  const rule = collectStore.getRule(task.ruleId);
  return {
    task,
    rule: rule ? { id: rule.id, name: rule.name, version: rule.version, startUrls: rule.rule.startUrls, updatedAt: rule.updatedAt } : null,
    items: collectStore.listItems(taskId),
    datasetCount: countDatasetByTask(taskId),
  };
}

function countDatasetByTask(taskId: string): number {
  const d: Db = getDb();
  const row = d.prepare('SELECT COUNT(*) AS c FROM dataset WHERE task_id = ?').get(taskId) as { c: number };
  return Number(row.c) || 0;
}

/** leadId 入口：CRM 线索 → comment_leads（imported_lead_id 反查）→ dataset/capture_run → 任务 → 规则 → 审计 */
function traceByLead(leadId: string): TraceResult {
  const d: Db = getDb();
  let crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?')
    .get(leadId) as Record<string, unknown> | undefined;
  let cls = d.prepare('SELECT * FROM comment_leads WHERE imported_lead_id = ? ORDER BY last_seen_at DESC')
    .all(leadId) as Array<Record<string, unknown>>;
  // leadId 也可能是评论线索 id 直查（或 CRM 线索不存在时兜底反查其来源）
  if (cls.length === 0) {
    const direct = d.prepare('SELECT * FROM comment_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
    if (direct) {
      cls = [direct];
      if (!crm && direct.imported_lead_id) {
        crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?')
          .get(String(direct.imported_lead_id)) as Record<string, unknown> | undefined;
      }
    }
  }

  const commentLeads: TraceResult['commentLeads'] = cls.map((c) => ({
    id: String(c.id),
    platform: String(c.platform),
    contentRef: String(c.content_ref ?? ''),
    sourceType: String(c.source_type ?? ''),
    authorName: String(c.author_name ?? ''),
    commentText: String(c.comment_text ?? ''),
    stage: String(c.stage ?? ''),
    intentScore: Number(c.intent_score) || 0,
    importedLeadId: c.imported_lead_id ? String(c.imported_lead_id) : null,
    /** v17.6 跟进策略（溯源项内展开查看；宽松解析不阻塞 trace） */
    followUpStrategy: parseFollowUpStrategy(c.follow_up_strategy),
    /** 行级 dataset 溯源（v16+，P14）：非空时 trace 精确回填该记录行 */
    datasetId: c.dataset_id ? String(c.dataset_id) : null,
    firstSeenAt: String(c.first_seen_at ?? ''),
    lastSeenAt: String(c.last_seen_at ?? ''),
  }));

  // 两条采集链并行追溯：①扩展引擎（dataset.url = contentRef 统一口径）②RPA/API（capture_content → capture_run）
  // P14：评论线索带行级 datasetId 时优先精确回填该行（旧行为按 URL 全量，同页全部评论混入）
  const datasetRows: TraceResult['datasetRows'] = [];
  const taskIds: string[] = [];
  const runIds: string[] = [];
  let captureRun: TraceResult['captureRun'] = null;
  for (const cl of commentLeads) {
    // P14：行级 datasetId 优先精确回填；命中即不再按 URL 全量（同页其它评论不混入），未命中才回退
    if (cl.datasetId) {
      const exact = collectStore.getDataset(cl.datasetId);
      if (exact) {
        datasetRows.push({ id: exact.id, taskId: exact.taskId, ruleId: exact.ruleId, url: exact.url, record: exact.record, capturedAt: exact.capturedAt });
        taskIds.push(exact.taskId);
        continue;
      }
    }
    if (!cl.contentRef) continue;
    for (const r of collectStore.listDatasetByUrl(cl.contentRef)) {
      if (datasetRows.some((row) => row.id === r.id)) continue; // 已回填（其他线索的精确行），去重
      datasetRows.push({ id: r.id, taskId: r.taskId, ruleId: r.ruleId, url: r.url, record: r.record, capturedAt: r.capturedAt });
      taskIds.push(r.taskId);
    }
    const cc = d.prepare('SELECT run_id FROM capture_content WHERE content_ref = ? LIMIT 1').get(cl.contentRef) as
      | { run_id: string }
      | undefined;
    if (cc) {
      runIds.push(String(cc.run_id));
      if (!captureRun) {
        const run = d.prepare('SELECT * FROM capture_run WHERE id = ?').get(String(cc.run_id)) as Record<string, unknown> | undefined;
        if (run) {
          captureRun = {
            id: String(run.id),
            platform: String(run.platform),
            keywordSummary: run.keyword_summary ? String(run.keyword_summary) : null,
            status: String(run.status),
            collected: Number(run.collected) || 0,
            startedAt: String(run.started_at ?? ''),
            finishedAt: run.finished_at ? String(run.finished_at) : null,
          };
        }
      }
    }
  }

  // WorkBuddy 直写线索（create_lead + sourceRef / write_comment_leads）：trace 审计反解 sourceTaskId/sourceDatasetId → 任务链
  const traceRows = d.prepare(`SELECT detail FROM rpa_audit_log WHERE run_id = ? AND event = 'trace' ORDER BY at ASC`)
    .all(leadId) as Array<{ detail?: unknown }>;
  const datasetIdCandidates: string[] = [];
  for (const row of traceRows) {
    const detail = String(row.detail ?? '');
    const t = detail.match(/taskId=([\w-]+)/);
    if (t) taskIds.push(t[1]);
    const ds = detail.match(/datasetId=([\w-]+)/);
    if (ds) datasetIdCandidates.push(ds[1]);
  }
  for (const dsId of datasetIdCandidates) {
    if (datasetRows.some((r) => r.id === dsId)) continue;
    const dsRow = collectStore.getDataset(dsId);
    if (dsRow) {
      taskIds.push(dsRow.taskId);
      datasetRows.push({
        id: dsRow.id, taskId: dsRow.taskId, ruleId: dsRow.ruleId, url: dsRow.url,
        record: dsRow.record, capturedAt: dsRow.capturedAt,
      });
    }
  }

  const chains = [...new Set(taskIds)]
    .map((id) => traceChainForTask(id))
    .filter((c): c is TraceChain => c !== null);

  const channel: TraceResult['channel'] = datasetRows.length > 0 || chains.length > 0
    ? 'extension-engine'
    : captureRun
      ? 'rpa-or-api'
      : 'unknown';
  const found = commentLeads.length > 0 || !!crm;
  return {
    entry: 'lead',
    found,
    channel,
    note: found ? undefined : `未找到 ${leadId} 对应的线索或采集痕迹`,
    commentLeads,
    crmLead: crm ? {
      id: String(crm.id),
      name: String(crm.name ?? ''),
      source: String(crm.source ?? ''),
      status: String(crm.status ?? ''),
      grade: String(crm.grade ?? ''),
      createdAt: String(crm.created_at ?? ''),
    } : null,
    datasetRows,
    captureRun,
    chains,
    // 审计串联：入口 id + CRM 线索 id（转换 trace 事件）+ 任务/作业 run id
    audit: auditByRunIds([leadId, ...commentLeads.map((c) => c.importedLeadId ?? ''), ...taskIds, ...runIds]),
  };
}

/** taskId 入口：任务 → 规则版本 → 条目 → 数据集统计 → 审计（datasetRows 回填任务入库记录行，P11） */
function traceByTask(taskId: string): TraceResult {
  const chain = traceChainForTask(taskId);
  if (!chain) throw new Error(`采集任务 ${taskId} 不存在`);
  return {
    entry: 'task',
    found: true,
    channel: chain.datasetCount > 0 ? 'extension-engine' : 'unknown',
    commentLeads: [],
    crmLead: null,
    datasetRows: collectStore.listDataset({ taskId, limit: 2000 }).map((r) => ({
      id: r.id, taskId: r.taskId, ruleId: r.ruleId, url: r.url, record: r.record, capturedAt: r.capturedAt,
    })),
    captureRun: null,
    chains: [chain],
    audit: auditByRunIds([taskId]),
  };
}

/** datasetId 入口：采集记录 → 任务 → 规则版本 → 审计 */
function traceByDataset(datasetId: string): TraceResult {
  const row = collectStore.getDataset(datasetId);
  if (!row) throw new Error(`采集记录 ${datasetId} 不存在`);
  const chain = traceChainForTask(row.taskId);
  return {
    entry: 'dataset',
    found: true,
    channel: 'extension-engine',
    commentLeads: [],
    crmLead: null,
    datasetRows: [{ id: row.id, taskId: row.taskId, ruleId: row.ruleId, url: row.url, record: row.record, capturedAt: row.capturedAt }],
    captureRun: null,
    chains: chain ? [chain] : [],
    audit: auditByRunIds([row.taskId]),
  };
}

/** 溯源查询入口：leadId / taskId / datasetId 三选一，且只能提供一个 */
export function trace(input: TraceInput): TraceResult {
  const provided = [input.leadId, input.taskId, input.datasetId].filter((v) => typeof v === 'string' && v.trim());
  if (provided.length !== 1) throw new Error('leadId / taskId / datasetId 三选一，且只能提供一个');
  if (input.taskId?.trim()) return traceByTask(input.taskId.trim());
  if (input.datasetId?.trim()) return traceByDataset(input.datasetId.trim());
  return traceByLead(input.leadId!.trim());
}
