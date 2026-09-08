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

export function formatNumber(n: number) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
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

export function todayStr() {
  return formatDate(Date.now());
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
      return JSON.parse(cleaned.slice(from, end + 1)) as T;
    }
    throw new Error('模型未返回合法 JSON');
  }
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
