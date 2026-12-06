/**
 * 评论采集 RPA 域门面（facade）—— 复核 / 留存清理 / YouTube API 通道 / 审计
 *
 * v2026-12 做减法：Playwright/随包 Chromium 执行通道及其批次编排已删除，
 * 已删除，唯一采集通道改为「用户本地 Chrome + Chrome 扩展 MV3」（docs/工作流/05-扩展采集引擎MVP.md）。
 * 本文件保留数据链能力：
 *   - 复核：批量通过 / 忽略（转线索由既有 commentLead 闸门承担）
 *   - 合规：按留存期清理结构化评论 + 审计留痕
 *   - YouTube Data API v3 官方采集通道（API 优先，落 capture_run/comment_capture 同链）
 *   - 批次历史查询（capture_run）
 */
import type { RpaAuditEntry, ReviewOutcome } from '../../../packages/comment-rpa/src/types';
import { captureStore, rpaAudit, listRuns } from './db';
import { createYouTubeApiCollector, explainApiError, YOUTUBE_API_KEY_STORE_KEY } from './youtube-api';
import { secureReadSync, secureSetSync } from '../secure-store';
import { retentionCutoff, DEFAULT_RETENTION_DAYS } from '../../../packages/comment-rpa/src/audit-model';
import type { ClockPort } from '../../../packages/comment-rpa/src/ports';

/** 系统时钟端口（留存期计算/审计时间戳） */
const systemClock: ClockPort = {
  now: () => new Date().toISOString(),
  nowMs: () => Date.now(),
};

/* ------------------------------------------------------------------ */
/* 作业入口                                                             */
/* ------------------------------------------------------------------ */

/**
 * 采集作业入口已迁移（B3）：唯一采集通道 = 用户本地 Chrome + MV3 扩展，
 * 调度与工作流触发统一走 client/services/collect（engine + facade）。
 * 本文件保留评论数据链能力（复核/清理/YouTube API/批次查询）。
 */

/** 复核：批量通过（转线索由既有 commentLead 闸门承担，这里只标记状态） */
export function reviewApprove(ids: string[]): ReviewOutcome {
  const ok = captureStore.setReviewStatusBatch(ids, 'approved');
  return { ok: ok.length > 0, updated: ok.length, skipped: ids.length - ok.length };
}

/** 复核：批量忽略 */
export function reviewIgnore(ids: string[]): ReviewOutcome {
  const ok = captureStore.setReviewStatusBatch(ids, 'ignored');
  return { ok: ok.length > 0, updated: ok.length, skipped: ids.length - ok.length };
}

/** 合规：按留存期清理结构化评论（一键清除 / 到期清理） */
export function purgeByRetention(days = DEFAULT_RETENTION_DAYS): { deleted: number; cutoff: string } {
  const cutoff = retentionCutoff(systemClock, days);
  const deleted = captureStore.purgeOlderThan(cutoff);
  const entry: RpaAuditEntry = {
    id: `rpaudit_${Date.now().toString(36)}_purge`,
    runId: '-', at: systemClock.now(), event: 'data-purged',
    platform: '-', scriptVersion: '-', detail: `清理 ${cutoff} 前评论 ${deleted} 条`,
  };
  rpaAudit.append(entry);
  return { deleted, cutoff };
}

/* ---------- YouTube Data API v3 官方采集通道 ---------- */

let youtubeCollector: ReturnType<typeof createYouTubeApiCollector> | null = null;

/** 惰性单例：HTTP 边界接 Electron net.fetch（走系统代理，含用户代理配置） */
function collector() {
  if (!youtubeCollector) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { net } = require('electron') as typeof import('electron');
    youtubeCollector = createYouTubeApiCollector(
      async (url) => {
        const res = await net.fetch(url);
        const body = await res.text();
        if (!res.ok) throw new Error(explainApiError(res.status, body));
        return body;
      },
      () => secureReadSync(YOUTUBE_API_KEY_STORE_KEY)
    );
  }
  return youtubeCollector;
}

export async function youtubeApiCollect(raw: Parameters<ReturnType<typeof createYouTubeApiCollector>['collect']>[0]) {
  return collector().collect(raw);
}

export function youtubeApiHasKey() {
  return collector().hasKey();
}

/** 写入/更新 API Key（secure-store 加密落盘；空串=清除） */
export async function youtubeApiKeySet(key: string) {
  await secureSetSync(YOUTUBE_API_KEY_STORE_KEY, key.trim());
  return { stored: key.trim().length > 0 };
}

export { listRuns };
