/**
 * digest 组装器（T-05-018..022/049）——弱关联核心：
 * 输入页面原始文本块（GUEST_TEXT_SCRIPT_V2 产出），**无前置 ICP 过滤**，
 * 全量分句 → 去重 → 打分排序 → PageDigest（top 段 + 截断 ≤4000 字符）。
 */
import type { PageDigest } from '../../../shared/contract';
import { splitSentences, mergeParagraphs, dedupeByHash, fnv1a } from './segmenter';
import { isPureNoise, noiseDensity } from './noise';
import { extractCompanies, extractRegions, extractDates, extractAmounts } from './entity';
import { hitSignals } from './signals';

const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export interface DigestInput {
  url: string;
  title?: string;
  headings?: string[];
  /** 正文/列表/评论原始块（页面脚本产出，未过滤） */
  blocks: string[];
  keywords: string[];
  siteKey?: string;
  /** 列表条目与评论（与正文分开计分） */
  lists?: string[];
  comments?: string[];
  now?: number;
}

/** 段信息量打分（T-05-019）：实体密度为主，噪音降权 */
function infoScore(block: string, siteKey?: string): number {
  let score = 0;
  const companies = extractCompanies(block);
  const amounts = extractAmounts(block);
  const dates = extractDates(block);
  score += companies.length * 3;
  score += amounts.length * 1.5;
  score += dates.length * 1;
  score += /(有限公司|集团|研究院|采购|招标|招聘|融资|注册)/.test(block) ? 1.5 : 0;
  const len = block.length;
  score += len >= 10 && len <= 120 ? 1.5 : len <= 200 ? 0.8 : 0.2;
  score -= noiseDensity(block, siteKey) * 4;
  return score;
}

/** 相关性预打分 0-100（T-05-021，弱分：只标注） */
export function relevancePreScore(
  text: string,
  keywords: string[]
): { score: number; keywordsHit: string[]; signals: string[] } {
  const keywordsHit = keywords.filter((k) => k && text.includes(k));
  const signals = hitSignals(text);
  const companies = extractCompanies(text);
  const score = Math.min(
    100,
    keywordsHit.length * 25 + companies.length * 15 + signals.length * 20
  );
  return { score, keywordsHit, signals };
}

const DIGEST_MAX_CHARS = 4000;

/** 组装 PageDigest（T-05-018/022：全量段排序取 top，截断 ≤4000 字符） */
export function buildPageDigest(input: DigestInput): PageDigest {
  const now = input.now ?? Date.now();
  // 1) 全量分句（正文+列表+评论合并池，评论天然带昵称行由噪音降权处理）
  const sentences = dedupeByHash([
    ...splitSentences((input.blocks ?? []).join('\n')),
    ...splitSentences((input.lists ?? []).join('\n')),
    ...splitSentences((input.comments ?? []).join('\n')),
  ]);
  // 2) 段聚合 + 纯噪音行丢弃（纯噪音连"记录"价值都没有，非纯噪音只降权）
  const paragraphs = mergeParagraphs(sentences).filter((p) => !isPureNoise(p, input.siteKey));
  // 3) 打分排序
  const scored = paragraphs
    .map((p) => ({ p, s: infoScore(p, input.siteKey) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.p);
  // 4) 关键词命中标注（不过滤）+ 实体汇总
  const keywordsHit = new Set<string>();
  for (const p of scored) {
    for (const k of input.keywords) {
      if (k && p.includes(k)) keywordsHit.add(k);
    }
  }
  const body = scored.slice(0, 40).join('\n');
  const entitiesText = `${input.title ?? ''}\n${body}`;
  // 5) 截断 ≤4000 字符
  const blocks: string[] = [];
  let total = 0;
  for (const p of scored) {
    if (total + p.length > DIGEST_MAX_CHARS) break;
    blocks.push(p);
    total += p.length;
  }
  return {
    digestId: uid('dg'),
    url: input.url,
    title: (input.title ?? '').slice(0, 200),
    headings: (input.headings ?? []).slice(0, 20),
    blocks,
    entities: {
      companies: extractCompanies(entitiesText),
      regions: extractRegions(entitiesText),
      dates: extractDates(entitiesText),
      amounts: extractAmounts(entitiesText),
    },
    keywordsHit: [...keywordsHit],
    relevancePre: relevancePreScore(`${input.title ?? ''} ${body}`, input.keywords).score,
    createdAt: new Date(now).toISOString(),
  };
}

/** digestId 独立可复算（url hash 一致性给 WP-06 缓存用） */
export function digestUrlHash(url: string): string {
  return fnv1a(url.split('#')[0]);
}
