/**
 * 数据生命周期统一服务（T-07-005，ADR-0016）
 *
 * 五类数据保留策略（PRD §9 #8 已决议，唯一事实源）：
 *   raw      原始浏览日志与证据    180 天 —— b2b_browse_logs / comment_evidence（含截图文件）/ evidence 与 captures 文件
 *   digest   Digest 派生          90 天  —— b2b_page_digests（派生可重算：原始 180 天 > 派生 90 天）
 *   session  会话记录             30 天  —— b2b_browse_sessions（连带 b2b_cruise_checkpoints 级联删除）
 *   audit    审计日志             180 天 —— audit_log（T-07-007 建表后生效，append-only 仅清理可删）
 *   config   配置与密钥           跟随应用生命周期 —— 不自动清理
 *
 * 清理铁律：到期清理前必须提示（main.ts 启动链用 preview + 原生 dialog 确认），
 * 用户确认后才执行 purgeExpired；未确认则跳过本轮，下次启动再提示。
 * 线索及业务证据引用不在自动清理范围（由用户显式操作，级联服务保证不断链）。
 *
 * 注：ai-summary-cache.json 自带 7 天 TTL（loadCacheFromDisk 载入即过滤），
 * 严于 90 天决议口径，不重复清理。
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDb, userDataDir } from './connection';
import { b2bMetaGet, b2bMetaSet } from './b2b-tables';
import { recordAudit } from './audit';

export const DATA_RETENTION = {
  /** 原始浏览日志与证据（天） */
  rawDays: 180,
  /** Digest 派生（天） */
  digestDays: 90,
  /** 会话记录（天） */
  sessionDays: 30,
  /** 审计日志（天） */
  auditDays: 180,
} as const;

export interface LifecycleCategoryCount {
  /** 原始浏览日志（b2b_browse_logs） */
  rawLogs: number;
  /** 评论线索截图证据（comment_evidence 行数） */
  evidenceRows: number;
  /** 过期证据/截图文件数（evidence 与 captures 目录，按 mtime） */
  evidenceFiles: number;
  /** Digest 派生（b2b_page_digests） */
  digests: number;
  /** 过期会话（b2b_browse_sessions） */
  sessions: number;
  /** 级联检查点（b2b_cruise_checkpoints） */
  checkpoints: number;
  /** 审计日志（audit_log；表未建时为 0） */
  audit: number;
}

export interface LifecyclePreview {
  cutoffs: { raw: string; digest: string; session: string; audit: string };
  counts: LifecycleCategoryCount;
  totalRows: number;
  totalFiles: number;
}

export interface LifecyclePurgeResult {
  counts: LifecycleCategoryCount;
  deletedFiles: string[];
  purgedAt: string;
}

function cutoffIso(days: number): string {
  return new Date(Date.now() - days * 864e5).toISOString();
}

function tableExists(d: any, table: string): boolean {
  return !!d
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
}

function countSafe(d: any, table: string, where: string, cutoff: string): number {
  if (!tableExists(d, table)) return 0;
  return (d.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${where}`).get(cutoff) as { c: number })
    .c;
}

/** userData 下的过期文件资产目录（原始证据类，按 mtime 判过期）。
 *  A-10-2：经 connection.userDataDir()（env 感知）取目录——去掉顶层 electron 导入，
 *  与 backup/restore 同治理口径（db 层全链 electron-free，真库测试可直接运行）。 */
function fileAssetDirs(): string[] {
  const root = userDataDir();
  return [path.join(root, 'evidence'), path.join(root, 'captures')];
}

function listExpiredFiles(cutoffMs: number): string[] {
  const out: string[] = [];
  for (const dir of fileAssetDirs()) {
    if (!fs.existsSync(dir)) continue;
    const walk = (p: string) => {
      for (const name of fs.readdirSync(p)) {
        const full = path.join(p, name);
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full);
        else if (st.mtimeMs < cutoffMs) out.push(full);
      }
    };
    walk(dir);
  }
  return out;
}

function emptyCounts(): LifecycleCategoryCount {
  return { rawLogs: 0, evidenceRows: 0, evidenceFiles: 0, digests: 0, sessions: 0, checkpoints: 0, audit: 0 };
}

/** 到期清点（不写库不删文件）：启动提示与影响确认共用 */
export function lifecyclePreview(): LifecyclePreview {
  const d = getDb();
  const raw = cutoffIso(DATA_RETENTION.rawDays);
  const digest = cutoffIso(DATA_RETENTION.digestDays);
  const session = cutoffIso(DATA_RETENTION.sessionDays);
  const audit = cutoffIso(DATA_RETENTION.auditDays);

  const sessions = countSafe(d, 'b2b_browse_sessions', 'ended_at IS NOT NULL AND ended_at < ?', session);
  const checkpoints = sessions
    ? (d
        .prepare(
          `SELECT COUNT(*) AS c FROM b2b_cruise_checkpoints WHERE session_id IN
           (SELECT id FROM b2b_browse_sessions WHERE ended_at IS NOT NULL AND ended_at < ?)`
        )
        .get(session) as { c: number }).c
    : 0;

  const counts: LifecycleCategoryCount = {
    rawLogs: countSafe(d, 'b2b_browse_logs', 'visited_at < ?', raw),
    evidenceRows: countSafe(d, 'comment_evidence', 'created_at < ?', raw),
    evidenceFiles: listExpiredFiles(Date.now() - DATA_RETENTION.rawDays * 864e5).length,
    digests: countSafe(d, 'b2b_page_digests', 'created_at < ?', digest),
    sessions,
    checkpoints,
    audit: countSafe(d, 'audit_log', 'ts < ?', audit),
  };

  return {
    cutoffs: { raw, digest, session, audit },
    counts,
    totalRows:
      counts.rawLogs + counts.evidenceRows + counts.digests + counts.sessions + counts.checkpoints + counts.audit,
    totalFiles: counts.evidenceFiles,
  };
}

/**
 * 执行到期清理（仅在用户确认后调用）。DB 删除在单事务内；文件逐个删除（失败忽略，留下轮）。
 * 水位记录 b2b_meta: lifecycle:last-purge（提示去重用）。
 */
export function purgeExpired(): LifecyclePurgeResult {
  const d = getDb();
  const raw = cutoffIso(DATA_RETENTION.rawDays);
  const digest = cutoffIso(DATA_RETENTION.digestDays);
  const session = cutoffIso(DATA_RETENTION.sessionDays);
  const audit = cutoffIso(DATA_RETENTION.auditDays);

  const counts = emptyCounts();
  const deletedFiles: string[] = [];

  d.transaction(() => {
    if (tableExists(d, 'b2b_browse_logs')) {
      counts.rawLogs = d.prepare('DELETE FROM b2b_browse_logs WHERE visited_at < ?').run(raw).changes;
    }
    if (tableExists(d, 'comment_evidence')) {
      counts.evidenceRows = d.prepare('DELETE FROM comment_evidence WHERE created_at < ?').run(raw).changes;
    }
    if (tableExists(d, 'b2b_page_digests')) {
      counts.digests = d.prepare('DELETE FROM b2b_page_digests WHERE created_at < ?').run(digest).changes;
    }
    if (tableExists(d, 'b2b_browse_sessions')) {
      // 会话 → 检查点级联（无外键，手动保证不断链）
      const ids = (
        d
          .prepare('SELECT id FROM b2b_browse_sessions WHERE ended_at IS NOT NULL AND ended_at < ?')
          .all(session) as Array<{ id: string }>
      ).map((r) => r.id);
      for (const id of ids) {
        if (tableExists(d, 'b2b_cruise_checkpoints')) {
          counts.checkpoints += d
            .prepare('DELETE FROM b2b_cruise_checkpoints WHERE session_id = ?')
            .run(id).changes;
        }
        counts.sessions += d.prepare('DELETE FROM b2b_browse_sessions WHERE id = ?').run(id).changes;
      }
    }
    if (tableExists(d, 'audit_log')) {
      counts.audit = d.prepare('DELETE FROM audit_log WHERE ts < ?').run(audit).changes;
    }
  })();

  // 文件资产（原始证据 180 天，按 mtime）：逐个删除，失败忽略
  for (const file of listExpiredFiles(Date.now() - DATA_RETENTION.rawDays * 864e5)) {
    try {
      fs.unlinkSync(file);
      deletedFiles.push(file);
      counts.evidenceFiles += 1;
    } catch {
      /* 留待下轮 */
    }
  }

  const purgedAt = new Date().toISOString();
  try {
    b2bMetaSet('lifecycle:last-purge', purgedAt);
  } catch {
    /* 水位失败不阻断 */
  }
  // 清理动作本身落审计（§8.6：到期清理前提示 + 全程可追溯；本次删除的审计行不计入）
  recordAudit({
    actor: 'backend-task',
    entry: 'background',
    action: 'purge',
    entityType: 'lifecycle',
    afterSummary: {
      purgedAt,
      counts: { ...counts },
      deletedFiles: deletedFiles.length,
    },
  });
  return { counts, deletedFiles, purgedAt };
}

/** 距上次清理的 ISO 时间（提示去重：同一天只提示一次） */
export function lastPurgeAt(): string | undefined {
  return b2bMetaGet('lifecycle:last-purge');
}
