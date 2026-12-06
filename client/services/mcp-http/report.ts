/**
 * 日报生成（v14.1.1 纯逻辑 + SQL 聚合装配）
 *
 * 设计：
 *   - buildDailyReport：纯函数（data → Markdown），无 IO 无时钟依赖，测试直接喂构造数据
 *   - collectDailyReportData：SQL 聚合（本地时区日期边界），从 ops.db 读窗口内数据
 *   - 日期边界纪律：days=1 表示"今天"（本地 00:00 起）；窗口起点 = 今天 -(days-1) 天的本地 00:00，
 *     转成 ISO 后与库内 UTC 时间戳比较，避免 UTC 偏移把当天算丢/算多
 */
import type { DatabaseSync } from 'node:sqlite';

/** 日报数据快照（buildDailyReport 的唯一输入） */
export interface DailyReportData {
  /** 本地日期键 YYYY-MM-DD（窗口最后一天，即"报告日"） */
  dateKey: string;
  /** 报告窗口天数（1~30） */
  days: number;
  /** RPA 采集：窗口内捕获的评论数与复核通过情况 */
  captured: { total: number; approved: number; approvalRate: number };
  /** CRM：窗口内新增线索数、窗口内成交数 */
  leads: { newCount: number; converted: number };
  /** 采集来源平台分布（窗口内，降序） */
  byPlatform: Array<{ platform: string; total: number }>;
  /** 意向分级分布（窗口内捕获） */
  byGrade: { high: number; medium: number; low: number; irrelevant: number };
}

/** 本地时区"今天 00:00"的毫秒时间戳 */
export function localMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 本地日期键（YYYY-MM-DD，随本地时区，不用 UTC 切割） */
export function localDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 纯函数：数据快照 → Markdown 日报文本（无 IO）
 * 口径：无数据时各指标显示 0，不隐藏行（Agent 与人都可对账）
 */
export function buildDailyReport(data: DailyReportData): string {
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  const lines: string[] = [];
  lines.push(`# 智客日报 · ${data.dateKey}`);
  lines.push('');
  lines.push(`> 统计窗口：近 ${data.days} 天（本地时区，截至当日 24:00）`);
  lines.push('');
  lines.push('## 采集');
  lines.push(`- 捕获评论：${data.captured.total} 条`);
  lines.push(`- 复核通过：${data.captured.approved} 条（通过率 ${pct(data.captured.approvalRate)}）`);
  lines.push(`- 意向分级：高 ${data.byGrade.high} / 中 ${data.byGrade.medium} / 低 ${data.byGrade.low} / 无关 ${data.byGrade.irrelevant}`);
  if (data.byPlatform.length) {
    lines.push('- 平台分布：' + data.byPlatform.map((p) => `${p.platform} ${p.total}`).join('、'));
  } else {
    lines.push('- 平台分布：无');
  }
  lines.push('');
  lines.push('## 线索');
  lines.push(`- 新增线索：${data.leads.newCount} 条`);
  lines.push(`- 窗口内成交：${data.leads.converted} 笔`);
  lines.push('');
  lines.push('## 采集产出链路');
  const funnel = data.captured.total
    ? `捕获 ${data.captured.total} → 通过 ${data.captured.approved} → 新增线索 ${data.leads.newCount} → 成交 ${data.leads.converted}`
    : '窗口内无采集数据';
  lines.push(`- ${funnel}`);
  lines.push('');
  return lines.join('\n');
}

/** SQL 聚合：从 ops.db 采集窗口数据（days clamp 1~30 在调用方保证） */
export function collectDailyReportData(d: DatabaseSync, days: number, nowMs: number): DailyReportData {
  const startIso = new Date(localMidnight(nowMs) - (days - 1) * 86_400_000).toISOString();
  const one = (sql: string, ...params: (string | number | null)[]): number => {
    const r = d.prepare(sql).get(...params) as { c: number } | undefined;
    return r?.c ?? 0;
  };
  const capturedTotal = one(
    `SELECT COUNT(*) AS c FROM comment_capture WHERE captured_at >= ?`, startIso,
  );
  const capturedApproved = one(
    `SELECT COUNT(*) AS c FROM comment_capture WHERE captured_at >= ? AND review_status = 'approved'`, startIso,
  );
  const byGradeRows = d.prepare(
    `SELECT grade, COUNT(*) AS c FROM comment_capture WHERE captured_at >= ? GROUP BY grade`,
  ).all(startIso) as Array<{ grade: string; c: number }>;
  const byGrade = { high: 0, medium: 0, low: 0, irrelevant: 0 };
  for (const r of byGradeRows) {
    if (r.grade in byGrade) byGrade[r.grade as keyof typeof byGrade] = r.c;
  }
  const byPlatformRows = d.prepare(
    `SELECT platform, COUNT(*) AS total FROM comment_capture WHERE captured_at >= ? GROUP BY platform ORDER BY total DESC`,
  ).all(startIso) as Array<{ platform: string; total: number }>;
  // 新增线索：created_at 窗口内；窗口内成交：status 推进到 Converted 且 updated_at 在窗口内（近似口径，注释明示）
  const leadsNew = one(
    `SELECT COUNT(*) AS c FROM leads WHERE created_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso,
  );
  const leadsConverted = one(
    `SELECT COUNT(*) AS c FROM leads WHERE status = 'Converted' AND updated_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso,
  );
  return {
    dateKey: localDateKey(nowMs),
    days,
    captured: {
      total: capturedTotal,
      approved: capturedApproved,
      approvalRate: capturedTotal ? capturedApproved / capturedTotal : 0,
    },
    leads: { newCount: leadsNew, converted: leadsConverted },
    byPlatform: byPlatformRows,
    byGrade,
  };
}
