/**
 * 摘要池（T-05-057..059）：V3 语义 = **全量 digest 段**（无 ICP 前置过滤），上限 200 LRU。
 * 旧 collectSnippets（ICP 前置过滤）退役为薄壳（T-05-060）。
 */
import type { PageDigest } from '../../../shared/contract';

export const POOL_MAX = 200;

export type DigestPool = Map<string, { url: string; text: string }>;

/**
 * 把 digest 的 blocks/headings 全量入池（hash 去重，LRU 淘汰最旧）。
 * 评论展开后的二次快照天然经 hash 去重合并（T-05-027）。
 * 返回新增条数。
 */
export function addDigestToPool(pool: DigestPool, digest: PageDigest): number {
  let added = 0;
  const entries: string[] = [...(digest.headings ?? []), ...(digest.blocks ?? [])];
  for (const text of entries) {
    const key = `h:${text.slice(0, 8)}:${text.length}`;
    // hash 级去重：同文不同来源只记一次
    if (pool.has(key)) continue;
    pool.set(key, { url: digest.url, text });
    added += 1;
    if (pool.size > POOL_MAX) {
      // Map 保持插入序：删最旧
      const oldest = pool.keys().next().value;
      if (oldest !== undefined) pool.delete(oldest);
    }
  }
  return added;
}

/** 池 → AI digest 文本（T-06-011 消费；来源标记 [标题|正文块]） */
export function poolToDigestText(
  pool: DigestPool,
  maxEntries: number,
  maxCharsPerLine = 160
): string {
  let i = 0;
  const lines: string[] = [];
  for (const [, v] of pool) {
    if (i >= maxEntries) break;
    lines.push(`${i + 1}. [${v.url.slice(0, 60)}] ${v.text.slice(0, maxCharsPerLine)}`);
    i += 1;
  }
  return lines.join('\n');
}
