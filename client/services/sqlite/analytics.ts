/**
 * SQLite 分析聚合（v13.2 口径，2026-12-11 从 MCP 工具层下沉）——
 * stats:* IPC 通道与 MCP zhike_stats / zhike_analytics_* 工具的唯一数据源。
 *
 * 全部纯只读聚合，零 IO 零时钟副作用。时间口径：库内 created_at / first_seen_at
 * 存 UTC ISO（toISOString），SQL date('now') 亦为 UTC，两侧对齐
 * （本地时区日报口径另见 services/daily-report.ts）。
 */
import { getDb } from './connection';

/** 阶段/状态展示顺序（空桶补零骨架，与历史工具面输出一致） */
const COMMENT_STAGE_ORDER = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];
const LEAD_STATUS_ORDER = ['Following', 'Valid', 'Appointed', 'Converted', 'Invalid'];

/** 线索域统计概览：CRM 线索按状态/分级计数、评论线索按阶段计数、近 7 日新增 */
export function statsOverview(): {
  leads: { total: number; byStatus: Record<string, number>; byGrade: Record<string, number>; last7DaysNew: number };
  commentLeads: { total: number; byStage: Record<string, number> };
} {
  const d = getDb();
  const leadStatus = d
    .prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`)
    .all() as { status: string; c: number }[];
  const leadGrade = d
    .prepare(`SELECT grade, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY grade`)
    .all() as { grade: string; c: number }[];
  const commentStage = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all() as { stage: string; c: number }[];
  const recent = d
    .prepare(`SELECT COUNT(*) AS c FROM leads WHERE created_at >= datetime('now', '-7 days')`)
    .get() as { c: number } | undefined;
  return {
    leads: {
      total: leadStatus.reduce((acc, x) => acc + x.c, 0),
      byStatus: Object.fromEntries(leadStatus.map((x) => [x.status, x.c])),
      byGrade: Object.fromEntries(leadGrade.map((x) => [x.grade, x.c])),
      last7DaysNew: recent?.c ?? 0,
    },
    commentLeads: {
      total: commentStage.reduce((acc, x) => acc + x.c, 0),
      byStage: Object.fromEntries(commentStage.map((x) => [x.stage, x.c])),
    },
  };
}

/** 获客漏斗：评论线索阶段分布 + CRM 线索状态分布 + 两级转化率 */
export function funnel(): {
  commentStages: Record<string, number>;
  leadStatuses: Record<string, number>;
  rates: { commentToLead: number; leadConvert: number };
} {
  const d = getDb();
  const stageRows = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all() as { stage: string; c: number }[];
  const statusRows = d
    .prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`)
    .all() as { status: string; c: number }[];
  const commentStages = Object.fromEntries(COMMENT_STAGE_ORDER.map((k) => [k, 0]));
  for (const r of stageRows) commentStages[r.stage] = r.c;
  const leadStatuses = Object.fromEntries(LEAD_STATUS_ORDER.map((k) => [k, 0]));
  for (const r of statusRows) leadStatuses[r.status] = r.c;
  const totalComments = Object.values(commentStages).reduce((a, b) => a + b, 0);
  const totalLeads = Object.values(leadStatuses).reduce((a, b) => a + b, 0);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    commentStages,
    leadStatuses,
    rates: {
      commentToLead: totalComments ? round(commentStages.Imported / totalComments) : 0,
      leadConvert: totalLeads ? round(leadStatuses.Converted / totalLeads) : 0,
    },
  };
}

/** 新增趋势：近 N 天按天聚合新增 CRM 线索与评论线索数（空日期补零，UTC 切片） */
export function trend(daysRaw: unknown): { days: number; series: Array<{ date: string; leadsNew: number; commentsNew: number }> } {
  const days = Math.max(1, Math.min(90, Math.round(Number(daysRaw) || 7)));
  const d = getDb();
  const series: { date: string; leadsNew: number; commentsNew: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(Date.now() - i * 86_400_000);
    series.push({ date: dt.toISOString().slice(0, 10), leadsNew: 0, commentsNew: 0 });
  }
  const idx = new Map(series.map((r, i) => [r.date, i]));
  const leadRows = d
    .prepare(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c FROM leads
       WHERE created_at >= date('now', ?) GROUP BY day`)
    .all(`-${days} days`) as { day: string; c: number }[];
  for (const r of leadRows) { const i = idx.get(r.day); if (i !== undefined) series[i].leadsNew = r.c; }
  const commentRows = d
    .prepare(`SELECT substr(first_seen_at, 1, 10) AS day, COUNT(*) AS c FROM comment_leads
       WHERE first_seen_at >= date('now', ?) GROUP BY day`)
    .all(`-${days} days`) as { day: string; c: number }[];
  for (const r of commentRows) { const i = idx.get(r.day); if (i !== undefined) series[i].commentsNew = r.c; }
  return { days, series };
}

/** 平台分布：评论线索按平台聚合（总数/已导入数/平均意向分），按总数降序 */
export function platformDist(): Array<{ platform: string; total: number; imported: number; avgIntentScore: number }> {
  const d = getDb();
  return d
    .prepare(`SELECT platform, COUNT(*) AS total, SUM(CASE WHEN stage = 'Imported' THEN 1 ELSE 0 END) AS imported,
       ROUND(AVG(intent_score), 1) AS avgIntentScore
     FROM comment_leads GROUP BY platform ORDER BY total DESC`)
    .all() as { platform: string; total: number; imported: number; avgIntentScore: number }[];
}
