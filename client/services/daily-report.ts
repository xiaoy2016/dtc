/**
 * 日报生成（v15.1 采集段 dataset 口径 + SQL 聚合装配；2026-12-11 从 client/mcp/report.ts 迁入 services）
 *
 * 职责：stats:dailyReport IPC 通道与 MCP zhike_daily_report 工具、调度器 daily-report 回调
 * 的唯一实现。
 *
 * 设计：
 *   - buildDailyReport：纯函数（data → Markdown），无 IO 无时钟依赖，测试直接喂构造数据
 *   - collectDailyReportData：SQL 聚合（本地时区日期边界），从 ops.db 读窗口内数据
 *   - 日期边界纪律：days=1 表示"今天"（本地 00:00 起）；窗口起点 = 今天 -(days-1) 天的本地 00:00，
 *     转成 ISO 后与库内 UTC 时间戳比较，避免 UTC 偏移把当天算丢/算多
 *   - 口径（v15.1，P12 修复）：采集段统计扩展引擎 dataset 链（任务数/入库记录/去重跳过/按规则分布），
 *     不再统计 comment_capture/复核通过率（RPA 时代口径已随通道删除）
 */

/** 连接句柄结构类型（better-sqlite3 与 node:sqlite 的公共子集） */
interface SqliteLike {
  prepare(sql: string): { get(...p: any[]): any; all(...p: any[]): any[] };
}

/** 日报数据快照（buildDailyReport 的唯一输入） */
export interface DailyReportData {
  /** 本地日期键 YYYY-MM-DD（窗口最后一天，即"报告日"） */
  dateKey: string;
  /** 报告窗口天数（1~30） */
  days: number;
  /** 扩展引擎采集（窗口内）：任务数 / 入库记录数 / 去重跳过数 */
  capture: { tasks: number; records: number; dedupSkipped: number };
  /** 按规则分布（窗口内入库记录，降序） */
  byRule: Array<{ ruleId: string; ruleName: string; total: number }>;
  /** CRM：窗口内新增线索数、窗口内成交数 */
  leads: { newCount: number; converted: number };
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
  const lines: string[] = [];
  lines.push(`# 智客日报 · ${data.dateKey}`);
  lines.push('');
  lines.push(`> 统计窗口：近 ${data.days} 天（本地时区，截至当日 24:00）`);
  lines.push('');
  lines.push('## 采集');
  lines.push(`- 采集任务：${data.capture.tasks} 个`);
  lines.push(`- 入库记录：${data.capture.records} 条`);
  lines.push(`- 去重跳过：${data.capture.dedupSkipped} 条`);
  if (data.byRule.length) {
    lines.push('- 按规则分布：' + data.byRule.map((r) => `${r.ruleName} ${r.total}`).join('、'));
  } else {
    lines.push('- 按规则分布：无');
  }
  lines.push('');
  lines.push('## 线索');
  lines.push(`- 新增线索：${data.leads.newCount} 条`);
  lines.push(`- 窗口内成交：${data.leads.converted} 笔`);
  lines.push('');
  lines.push('## 采集产出链路');
  const funnel = data.capture.tasks
    ? `任务 ${data.capture.tasks} → 入库 ${data.capture.records} → 新增线索 ${data.leads.newCount} → 成交 ${data.leads.converted}`
    : '窗口内无采集数据';
  lines.push(`- ${funnel}`);
  lines.push('');
  return lines.join('\n');
}

/** SQL 聚合：从 ops.db 采集窗口数据（days clamp 1~30 在调用方保证） */
export function collectDailyReportData(d: SqliteLike, days: number, nowMs: number): DailyReportData {
  const startIso = new Date(localMidnight(nowMs) - (days - 1) * 86_400_000).toISOString();
  const one = (sql: string, ...params: (string | number | null)[]): number => {
    const r = d.prepare(sql).get(...params) as { c: number } | undefined;
    return r?.c ?? 0;
  };
  // 扩展引擎采集口径：任务按 created_at、入库记录按 captured_at 计窗口；
  // 去重跳过按窗口内创建任务的 skipped 累计值求和（任务级累计数的窗口近似口径）
  const captureTasks = one(
    `SELECT COUNT(*) AS c FROM capture_tasks WHERE created_at >= ?`, startIso,
  );
  const captureRecords = one(
    `SELECT COUNT(*) AS c FROM dataset WHERE captured_at >= ?`, startIso,
  );
  const dedupSkipped = one(
    `SELECT COALESCE(SUM(skipped), 0) AS c FROM capture_tasks WHERE created_at >= ?`, startIso,
  );
  const byRuleRows = d.prepare(`
    SELECT d.rule_id AS ruleId, COALESCE(r.name, d.rule_id) AS ruleName, COUNT(*) AS c
    FROM dataset d LEFT JOIN capture_rules r ON r.id = d.rule_id
    WHERE d.captured_at >= ? GROUP BY d.rule_id ORDER BY c DESC
  `).all(startIso) as Array<{ ruleId: string; ruleName: string; c: number }>;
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
    capture: { tasks: captureTasks, records: captureRecords, dedupSkipped },
    byRule: byRuleRows.map((r) => ({ ruleId: r.ruleId, ruleName: r.ruleName, total: Number(r.c) || 0 })),
    leads: { newCount: leadsNew, converted: leadsConverted },
  };
}
