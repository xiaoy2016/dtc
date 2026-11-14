import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

export function formatDateTime(input: string | number | Date) {
  const d = new Date(input);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function formatDate(input: string | number | Date) {
  return formatDateTime(input).slice(0, 10);
}

/** 紧凑计数（看板 / 图表用）：12500 → 1.3w，1500 → 1.5k */
export function formatNumber(n: number) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** 金额（合同 / 预算用）：88000 → ¥88,000。非法值按 0 处理，不显示 NaN */
export function formatCurrency(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  return `¥${v.toLocaleString('zh-CN')}`;
}

/** 中文字符按 1 字计，英文按单词计，估算公众号阅读时长 */
export function wordCount(markdown: string) {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[#>*`_\-[\]()!]/g, ' ');
  const cjk = (plain.match(/[\u4e00-\u9fa5]/g) || []).length;
  const words = (plain.match(/[a-zA-Z]+/g) || []).length;
  return cjk + words;
}

export function readingMinutes(markdown: string) {
  return Math.max(1, Math.round(wordCount(markdown) / 350));
}

/* ------------------------------ 日期工具（全端唯一实现） ------------------------------ */
/* 其它模块一律 import 这里，禁止再内联 pad / 星期数组 / 日期加减 */

/** 两位补零 */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Date → YYYY-MM-DD */
export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 今天（YYYY-MM-DD），本地时区 */
export function todayStr(): string {
  return toDateStr(new Date());
}

/** 周一起算的周起始日（YYYY-MM-DD） */
export function weekStart(today = new Date()): string {
  const d = new Date(today);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return toDateStr(d);
}

/** 日期加减天数（入参出参均为 YYYY-MM-DD） */
export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

/**
 * 星期标签 —— 两份并存是因为索引语义不同，不可混用：
 * - `WEEKDAY_LABELS`：对齐 `Date.getDay()`，索引 0 = 周日
 * - `WEEK_VIEW_LABELS`：周视图 / 月视图渲染用，索引 0 = 周一
 */
export const WEEKDAY_LABELS = [
  '周日', '周一', '周二', '周三', '周四', '周五', '周六',
] as const;

export const WEEK_VIEW_LABELS = [
  '周一', '周二', '周三', '周四', '周五', '周六', '周日',
] as const;

/** 近 N 天日期序列（含今天，升序） */
export function recentDays(n: number, today = new Date()): string[] {
  const end = toDateStr(today);
  return Array.from({ length: n }, (_, i) => addDays(end, i - (n - 1)));
}

/** 从 LLM 输出里稳健提取 JSON（兼容 ```json 代码块包裹） */
export function extractJson<T>(text: string): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const arrStart = cleaned.indexOf('[');
    const isArr = arrStart !== -1 && (start === -1 || arrStart < start);
    const from = isArr ? arrStart : start;
    const endChar = isArr ? ']' : '}';
    const end = cleaned.lastIndexOf(endChar);
    if (from !== -1 && end > from) {
      // OP-14：二次解析同样可能失败，统一包装为友好提示，不抛原始 SyntaxError
      try {
        return JSON.parse(cleaned.slice(from, end + 1)) as T;
      } catch {
        throw new Error('模型未返回合法 JSON');
      }
    }
    throw new Error('模型未返回合法 JSON');
  }
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
