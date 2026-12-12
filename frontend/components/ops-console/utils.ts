/**
 * 执行台共享工具（任务表 / 溯源抽屉共用）
 */

/** 标题字段优先级：拿到人类可读主文本 */
const TITLE_KEYS = ['title', 'name', 'content', 'summary', 'author', 'text'];

/** 空白清洗：页面字段常带换行/连续空格，挤裂单行布局 */
export const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();

interface RecordLike {
  record?: Record<string, unknown> | null;
  url: string;
}

/** 行主文本：标题字段优先，兜底取第一个非空字段值，最后兜底 URL */
export function mainText(r: RecordLike): string {
  const rec = r.record ?? {};
  for (const k of TITLE_KEYS) {
    if (rec[k] !== undefined && clean(rec[k])) return clean(rec[k]);
  }
  for (const v of Object.values(rec)) {
    const c = clean(v);
    if (c) return c;
  }
  return r.url;
}

/** id 收敛展示：前缀 + 前 8 位（全量在 title 与审计里） */
export function shortId(id: string): string {
  const m = id.match(/^([a-z]+)-([0-9a-f]{8})/i);
  return m ? `${m[1]}-${m[2]}…` : id;
}

/** 执行耗时（创建 → 收口；未收口显示「进行中」） */
export function durationLabel(startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return '进行中';
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '-';
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
}

/** 任务/记录时间（MM-dd HH:mm） */
export function timeLabel(iso: string | null): string {
  return iso ? iso.slice(5, 16).replace('T', ' ') : '-';
}
