/**
 * 评论去重（纯函数）
 *
 * 两层去重：
 *   1. 行内去重：页面解析出的评论行按 key 去重（同一条评论在滚动中被重复解析）。
 *   2. 跨批幂等：key 作为 comment_capture.id，SQLite 主键冲突即静默跳过（由 store 实现）。
 *
 * key 口径 = platform | accountId | 归一化作者 | 归一化文本（v14.2.2 扩键：多账号并行采集时
 * 不同账号抓到的同一条评论必须各自入库，缺 accountId 段会导致跨账号误去重）。
 * 归一化沿用 lead-normalize 的语义（去空白 / 全半角统一 / 大小写折叠）。
 * 本函数是包内唯一的归一化实现（rule-engine 打分同样复用）。
 */

/** 归一化昵称/文本：全角转半角 + 去所有空白 + 小写折叠 */
export function normalizeKeyPart(s: string): string {
  return (s ?? '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 生成评论去重键（accountId 为空/空串归一为 '-'，即未挂账号的历史口径） */
export function makeCommentId(platform: string, accountId: string | undefined, authorName: string, commentText: string): string {
  return `${platform}|${accountId || '-'}|${normalizeKeyPart(authorName)}|${normalizeKeyPart(commentText).slice(0, 120)}`;
}

/** 内容键归一化：origin + pathname，去 query/fragment（与 mining content-cursor 同口径） */
export function normalizeContentKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return url.split(/[?#]/)[0].replace(/\/+$/, '');
  }
}

/**
 * 行内去重：保留首次出现（按 makeCommentId，含 accountId 段）。
 * @param rows 解析出的评论行
 * @param platform 平台键
 * @param accountId 采集账号（并行多账号时各自独立去重窗口）
 * @param seen 跨轮已见集合（可选，用于同一详情页多轮滚动间去重）
 */
export function dedupeRows<T extends { authorName: string; commentText: string }>(
  rows: T[],
  platform: string,
  accountId?: string,
  seen?: Set<string>
): T[] {
  const local = seen ?? new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    if (!r.authorName || !r.commentText) continue;
    const key = makeCommentId(platform, accountId, r.authorName, r.commentText);
    if (local.has(key)) continue;
    local.add(key);
    out.push(r);
  }
  return out;
}
