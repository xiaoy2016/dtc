/**
 * 统一审计追踪服务（T-07-007，ADR-0018）
 *
 * 表：audit_log（append-only，仅生命周期清理可删——T-07-005 purgeExpired 180 天）。
 * 权威审计在主进程执行层（db 服务函数）落库，与业务写入同事务上下文；
 * 渲染层 ops-agent 会话内审计仅作 UI 回显，不作为执行链事实源。
 *
 * 口径（PRD §8.6/FR-A6.5）：操作者 actor / 来源入口 entry / 确认信息 confirmId /
 * 前后摘要 before/after（变更字段 JSON，经 maskPII 脱敏，不记录 API Key）/ 时间 /
 * 结果 / 错误码 / 幂等键 operationId / 关联实体 entity_type+entity_id——
 * 任一写操作可按 entity 或 operationId 查完整执行链。
 *
 * actor/entry 约定：
 *   - 业务写路径（线索/工单等）由 IPC 与 Agent 写工具共用，统一记 actor='local-user'、
 *     entry='tool-view'（执行层无法区分发起端，执行链以 requestId/operationId 贯穿）
 *   - 后台动作（生命周期清理/备份恢复）记 actor='backend-task'、entry='background'
 */
import { getDb } from './connection';
import { maskPII, redactLog } from '../../shared/security/untrusted';

export type AuditActor = 'local-user' | 'agent' | 'backend-task';
export type AuditEntry = 'agent' | 'tool-view' | 'background';
export type AuditResult = 'ok' | 'partial' | 'failed';

export interface AuditRecordInput {
  actor?: AuditActor;
  entry?: AuditEntry;
  action: string;
  entityType: string;
  entityId?: string;
  operationId?: string;
  confirmId?: string;
  /** 变更前摘要：仅放变化字段，字符串值经 maskPII 脱敏 */
  beforeSummary?: Record<string, unknown>;
  afterSummary?: Record<string, unknown>;
  result?: AuditResult;
  errorCode?: string;
}

export interface AuditQuery {
  entityType?: string;
  entityId?: string;
  operationId?: string;
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface AuditRow {
  id: string;
  ts: string;
  actor: AuditActor;
  entry: AuditEntry;
  action: string;
  entityType: string;
  entityId: string;
  operationId: string;
  confirmId: string;
  beforeSummary: Record<string, unknown>;
  afterSummary: Record<string, unknown>;
  result: AuditResult;
  errorCode: string;
}

function summarize(summary: Record<string, unknown> | undefined): string {
  if (!summary || Object.keys(summary).length === 0) return '';
  // 摘要截断 + 双层脱敏：redactLog（API key/token/Bearer/路径——A-10-1：此前只接 maskPII，
  // 密钥类明文会落审计表，违背文件头「不记录 API Key」口径）→ maskPII（身份证/银行卡）
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(summary)) {
    safe[k] = typeof v === 'string' ? maskPII(redactLog(v)) : v;
  }
  let json = JSON.stringify(safe);
  if (json.length > 2000) json = `${json.slice(0, 2000)}…(truncated)`;
  return json;
}

let seq = 0;
function newAuditId(): string {
  seq = (seq + 1) % 1_000_000;
  return `aud-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/**
 * 追加审计（append-only：仅 INSERT）。调用方事务内调用则与业务写入同原子性；
 * 独立调用时自身即单语句事务。审计失败不阻断业务写入（console 告警留痕）。
 */
export function recordAudit(input: AuditRecordInput): string {
  const id = newAuditId();
  const ts = new Date().toISOString();
  try {
    getDb()
      .prepare(
        `INSERT INTO audit_log
           (id, ts, actor, entry, action, entity_type, entity_id,
            operation_id, confirm_id, before_summary, after_summary, result, error_code)
         VALUES
           (@id, @ts, @actor, @entry, @action, @entityType, @entityId,
            @operationId, @confirmId, @beforeSummary, @afterSummary, @result, @errorCode)`
      )
      .run({
        id,
        ts,
        actor: input.actor ?? 'local-user',
        entry: input.entry ?? 'tool-view',
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? '',
        operationId: input.operationId ?? '',
        confirmId: input.confirmId ?? '',
        beforeSummary: summarize(input.beforeSummary),
        afterSummary: summarize(input.afterSummary),
        result: input.result ?? 'ok',
        errorCode: input.errorCode ?? '',
      });
  } catch (e) {
    console.warn('[audit] 审计写入失败:', (e as Error).message);
  }
  return id;
}

/** 执行链查询：按实体 / 幂等键 / 动作 / 时间段过滤，时间倒序 */
export function auditQuery(query: AuditQuery = {}): AuditRow[] {
  const d = getDb();
  const where: string[] = [];
  const params: Record<string, unknown> = { limit: Math.min(query.limit ?? 100, 500) };
  if (query.entityType) { where.push('entity_type = @entityType'); params.entityType = query.entityType; }
  if (query.entityId) { where.push('entity_id = @entityId'); params.entityId = query.entityId; }
  if (query.operationId) { where.push('operation_id = @operationId'); params.operationId = query.operationId; }
  if (query.action) { where.push('action = @action'); params.action = query.action; }
  if (query.from) { where.push('ts >= @from'); params.from = query.from; }
  if (query.to) { where.push('ts <= @to'); params.to = query.to; }

  const rows = d
    .prepare(
      `SELECT * FROM audit_log
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ts DESC, id DESC LIMIT @limit`
    )
    .all(params) as Array<Record<string, string | null>>;

  // 兼容历史纯文本摘要：flywheelAudit / actionTaskUpdate 曾把 after_summary 写成
  // 纯文本（如 "pending → done"），无条件 JSON.parse 会让执行链查询整体崩溃。
  // 解析失败时包成 { detail: 原文 }，保证任何一行日志都可读。
  const parseSummary = (raw: string | null): Record<string, unknown> => {
    if (!raw) return {};
    try {
      const v = JSON.parse(raw);
      return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { detail: String(v) };
    } catch {
      return { detail: raw };
    }
  };
  return rows.map((r) => ({
    id: r.id ?? '',
    ts: r.ts ?? '',
    actor: r.actor as AuditRow['actor'],
    entry: r.entry as AuditRow['entry'],
    action: r.action ?? '',
    entityType: r.entity_type ?? '',
    entityId: r.entity_id ?? '',
    operationId: r.operation_id ?? '',
    confirmId: r.confirm_id ?? '',
    beforeSummary: parseSummary(r.before_summary),
    afterSummary: parseSummary(r.after_summary),
    result: r.result as AuditRow['result'],
    errorCode: r.error_code ?? '',
  }));
}
