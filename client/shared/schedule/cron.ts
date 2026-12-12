/**
 * cron 表达式最小解析器（纯逻辑，无 IO）
 *
 * 支持语法（5 段：分 时 日 月 周）：
 *   - 星号         任意值
 *   - 星号斜杠n    步进（如每 15 分钟 → "星号/15"）
 *   - a-b          范围（含端点）
 *   - a-b/n        范围 + 步进
 *   - a,b,c        列表（各项可各自带范围/步进）
 *
 * 星期约定：0 与 7 均为周日（1~6 = 周一~周六），与 JS Date.getDay() 对齐。
 * 「日 + 星期」语义遵循 vixie cron：两者均受限（非星号）时取并集（任一命中即触发），
 * 否则取交集。此细节由测试锁定，改动必须同步测试。
 *
 * 时区：nextRun 全程使用本地时区（Date 默认行为），与调度器落库口径一致。
 *
 * 语义注记（A-2-4，设计选择非 vixie 兼容）：单值步进「N/step」按 {N} 解析
 * （vixie cron 语义为 N-max/step）。本项目调度表达式均为内部/受控输入，
 * 「*\/5」等星号步进不受影响；行为由 cron.test 锁定，改动必须同步测试。
 */

export interface CronFields {
  minute: number[];
  hour: number[];
  day: number[];
  month: number[];
  /** 0=周日 … 6=周六（7 已归一为 0） */
  weekday: number[];
}

/** 字段名 → 取值边界 */
const FIELD_BOUNDS: Record<string, [number, number]> = {
  minute: [0, 59],
  hour: [0, 23],
  day: [1, 31],
  month: [1, 12],
  weekday: [0, 7],
};

/** 解析单个字段表达式 → 升序去重的取值集合；非法即抛错（fail-fast，调度落库前拦截） */
function parseField(expr: string, field: string): number[] {
  const [min, max] = FIELD_BOUNDS[field];
  const values = new Set<number>();
  for (const part of expr.split(',')) {
    if (!part) throw new Error(`cron ${field} 字段存在空项：${expr}`);
    // [范围][步进]
    const m = /^(?:(\d+)-(\d+)|(\d+)|\*)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`cron ${field} 字段格式非法：${part}`);
    const step = m[4] ? Number(m[4]) : 1;
    if (step < 1) throw new Error(`cron ${field} 步进必须 >= 1：${part}`);
    let lo: number, hi: number;
    if (m[1] !== undefined) {
      lo = Number(m[1]); hi = Number(m[2]);
    } else if (m[3] !== undefined) {
      lo = hi = Number(m[3]);
    } else {
      lo = min; hi = max; // `*`
    }
    if (lo < min || hi > max || lo > hi) {
      throw new Error(`cron ${field} 取值越界（${min}~${max}）：${part}`);
    }
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

/** 解析 5 段 cron 表达式；段数/字段非法即抛错 */
export function parseCron(expr: string): CronFields {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`cron 表达式须为 5 段（分 时 日 月 周）：${expr}`);
  }
  const weekdayRaw = parseField(parts[4], 'weekday');
  return {
    minute: parseField(parts[0], 'minute'),
    hour: parseField(parts[1], 'hour'),
    day: parseField(parts[2], 'day'),
    month: parseField(parts[3], 'month'),
    // 7 → 0（周日归一）
    weekday: [...new Set(weekdayRaw.map((v) => (v === 7 ? 0 : v)))].sort((a, b) => a - b),
  };
}

/** 月份天数（闰年已计）；month: 1~12 */
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 当日「日/星期」约束是否命中（vixie 语义：双受限取并集） */
function dayMatches(f: CronFields, d: Date): boolean {
  const dayAll = f.day.length === 31;
  const weekdayAll = f.weekday.length === 7;
  if (dayAll && weekdayAll) return true;
  const domHit = f.day.includes(d.getDate());
  const dowHit = f.weekday.includes(d.getDay());
  if (dayAll) return dowHit;
  if (weekdayAll) return domHit;
  return domHit || dowHit;
}

/**
 * 计算下一次触发时刻（毫秒时间戳，本地时区）。
 * - 严格大于 fromMs（同分钟内重复计算不会原地触发）
 * - 无匹配（如 2 月 30 日）返回 null；搜索上限 8 年兜底
 */
export function nextRun(expr: string, fromMs: number): number | null {
  const f = parseCron(expr);
  const d = new Date(fromMs);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);

  const limit = fromMs + 8 * 366 * 86_400_000;
  while (d.getTime() <= limit) {
    if (!f.month.includes(d.getMonth() + 1)) {
      // 快进：下月 1 日 00:00
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (daysInMonth(d.getFullYear(), d.getMonth() + 1) < d.getDate()) {
      // 日越界（如 2/30）：快进到下月
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(f, d)) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!f.hour.includes(d.getHours())) {
      // 今日还有更晚的匹配小时则快进到它，否则明天 00:00
      const later = f.hour.find((h) => h > d.getHours());
      if (later !== undefined) {
        d.setHours(later, 0, 0, 0);
      } else {
        d.setDate(d.getDate() + 1);
        d.setHours(0, 0, 0, 0);
      }
      continue;
    }
    if (!f.minute.includes(d.getMinutes())) {
      const later = f.minute.find((m) => m > d.getMinutes());
      if (later !== undefined) {
        d.setMinutes(later, 0, 0);
      } else {
        d.setHours(d.getHours() + 1, 0, 0, 0);
      }
      continue;
    }
    return d.getTime();
  }
  return null;
}
