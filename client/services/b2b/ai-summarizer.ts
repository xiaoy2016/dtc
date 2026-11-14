/**
 * V3 AI 摘要引擎（WP-06）——三段式：看到什么 / 发现什么 / 总结什么（R7）。
 *
 * 设计要点：
 *  - 输入为 PageDigest（WP-05 全量摘要，无 ICP 前置过滤）；AI 自行甄别相关性（弱关联 R2）
 *  - 单页 summarizePage / 批量 summarizeBatch（≤8 页/次，超预算裁剪）
 *  - 缓存：urlHash 命中直接复用（内存级；持久化摘要存 digest 表 summary_json，随引擎接入）
 *  - 失败分类 + 批量失败自动降级为逐页调用（单页失败不拖垮整批）
 *  - 提示注入消毒：digest 文本中的"忽略指令"类内容打标过滤（T-06-028）
 *  - 成本：优先读 LLM usage，缺省按字符数估算
 */
import { chat } from '../llm';
import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
import type { AiPageSummary, ChatMessage, LLMProviderId, PageDigest } from '../../shared/contract';
import { BOUNDARY_RULE, untrustedBlock } from '../../shared/untrusted';

const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const PROMPT_VER = 'v3-summary-1';
export const AI_MAX_TOKENS = 4000;

export interface AiSummaryConfig {
  provider: LLMProviderId;
  model: string;
  baseUrl?: string;
  apiKey: string;
}

/* ---------- 提示注入消毒（T-06-028/029） ---------- */

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/gi,
  / disregard (all|any|previous) (instructions|rules) /gi,
  /忽略(之前|以上|上述|前面)的?(指令|要求|设定|提示)/g,
  /(你现在是|from now on you are)\s*/gi,
  /system\s*[:：]\s*/gi,
];

export function sanitizeDigestText(text: string): string {
  let out = text;
  for (const re of INJECTION_PATTERNS) {
    out = out.replace(re, '[已过滤疑似指令内容]');
  }
  return out;
}

function sanitizeDigest(d: PageDigest): PageDigest {
  return {
    ...d,
    title: sanitizeDigestText(d.title ?? ''),
    headings: (d.headings ?? []).map(sanitizeDigestText),
    blocks: (d.blocks ?? []).map(sanitizeDigestText),
  };
}

/* ---------- schema 校验（T-06-006/007/008） ---------- */

const RELEVANCES = new Set(['relevant', 'partial', 'noise']);

/** 宽容 JSON 抽取（代码围栏/前后缀容忍） */
export function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json|```/g, '').trim();
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* 继续 */ }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { /* 放弃 */ } }
  return null;
}

/** 校验并规整单条摘要；畸形输入返回 null（跳过该条不炸整体） */
export function validateSummary(raw: unknown, digestId: string): AiPageSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const saw = str(o.saw, 120);
  const summary = str(o.summary ?? o.sum, 200);
  const found = Array.isArray(o.found)
    ? o.found.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.slice(0, 120)).slice(0, 10)
    : [];
  const relevance = typeof o.relevance === 'string' && RELEVANCES.has(o.relevance)
    ? (o.relevance as AiPageSummary['relevance'])
    : null;
  const relevanceScore = typeof o.relevanceScore === 'number' && o.relevanceScore >= 0 && o.relevanceScore <= 100
    ? Math.round(o.relevanceScore)
    : relevance === 'relevant' ? 80 : relevance === 'partial' ? 55 : 10;
  const confidence = typeof o.confidence === 'number'
    ? Math.min(1, Math.max(0, o.confidence))
    : 0.6;
  if (!saw && found.length === 0 && !summary) return null; // 三段全空 = 无效
  return {
    summaryId: uid('sm'),
    digestId,
    saw,
    found,
    summary,
    relevance: relevance ?? 'noise',
    relevanceScore,
    confidence,
    promptVer: PROMPT_VER,
    createdAt: new Date().toISOString(),
  };
}

/* ---------- prompt（T-06-002..005/027） ---------- */

const SYSTEM_PROMPT = `你是"自主浏览获客助手"的页面理解引擎。输入是一个或多个网页的内容摘要（digest，全量记录、未按 ICP 预过滤）。
对每个 digest 输出三段式理解：
- saw（看到什么）：该页主体内容，≤60 字，客观描述；
- found（发现什么）：值得注意的信号列表（企业名/采购/招标/招聘/融资/新设立等），没有则为空数组，每条 ≤60 字并含具体名称；
- summary（总结什么）：结合用户 ICP 画像对该页获客价值的一句话判断（≤80 字），无关就直说"与 ICP 无关"。
另输出 relevance（relevant|partial|noise）、relevanceScore（0-100）、confidence（0-1）。
全部用中文。只输出一个 JSON 对象，格式：
{"summaries":[{"digestId":"...","saw":"...","found":[],"summary":"...","relevance":"relevant","relevanceScore":80,"confidence":0.9}]}
不要输出任何其他文字。${BOUNDARY_RULE}`;

/** digest 文本块：外部内容字段（标题/结构/实体/正文）一律 untrustedBlock 包裹（T-E10-002，
 *  ADR-0009）；sanitizeDigestText 黑名单保留为包裹前辅助层。digestId/URL/ICP 命中为
 *  本地生成的可信元数据，不包裹。 */
function digestBlock(d: PageDigest): string {
  const ents = d.entities ?? { companies: [], regions: [], dates: [], amounts: [] };
  const title = untrustedBlock('网页正文', sanitizeDigestText(d.title ?? ''));
  const headings = (d.headings ?? []).slice(0, 6).map(sanitizeDigestText).join(' | ');
  const entities = [
    `公司[${(ents.companies ?? []).slice(0, 6).map(sanitizeDigestText).join('、') || '—'}]`,
    `区域[${(ents.regions ?? []).slice(0, 4).map(sanitizeDigestText).join('、') || '—'}]`,
    `金额[${(ents.amounts ?? []).slice(0, 3).map(sanitizeDigestText).join('、') || '—'}]`,
  ].join(' ');
  const blocks = (d.blocks ?? []).slice(0, 12).map(sanitizeDigestText).join(' / ');
  return [
    `digestId: ${d.digestId}`,
    `URL: ${d.url}`,
    title ? `标题: ${title}` : null,
    headings ? `标题结构: ${untrustedBlock('网页正文', headings)}` : null,
    `实体: ${untrustedBlock('网页正文', entities)}`,
    `ICP关键词命中: ${(d.keywordsHit ?? []).join('、') || '—'}`,
    `内容: ${untrustedBlock('网页正文', blocks.slice(0, 1400)) || '—'}`,
  ].filter((l): l is string => l !== null).join('\n');
}

export function buildSummaryPrompt(digests: PageDigest[]): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: digests.map(digestBlock).join('\n\n----\n\n') },
  ];
}

/* ---------- 预算与裁剪（T-06-011/012/036） ---------- */

export function estimateChars(digests: PageDigest[]): number {
  return digests.reduce((acc, d) => acc + digestBlock(d).length, 0);
}

/** 单次调用字符预算（≈ token×3 中文字符），默认 12000 字符 ≈ 4k tokens 输入侧 */
const CALL_CHAR_BUDGET = 12_000;

/** 超预算裁剪：按 relevancePre 降序保留头部 digest，块数同步收缩 */
export function trimDigestsForBudget(digests: PageDigest[], budgetChars = CALL_CHAR_BUDGET): PageDigest[] {
  const sorted = [...digests].sort((a, b) => (b.relevancePre ?? 0) - (a.relevancePre ?? 0));
  const out: PageDigest[] = [];
  let total = 0;
  for (const d of sorted) {
    const size = digestBlock(d).length;
    if (total + size > budgetChars) {
      // 收缩块数再试一次（保留标题+前4块）
      const shrunk: PageDigest = { ...d, blocks: (d.blocks ?? []).slice(0, 4) };
      const shrinkSize = digestBlock(shrunk).length;
      if (total + shrinkSize > budgetChars) break;
      out.push(shrunk);
      total += shrinkSize;
      continue;
    }
    out.push(d);
    total += size;
  }
  return out;
}

/* ---------- 失败分类（T-06-016） ---------- */

export type ChatFailureReason = 'rate-limit' | 'auth' | 'timeout' | 'network' | 'parse' | 'unknown';

export function classifyChatError(e: unknown): ChatFailureReason {
  const msg = e instanceof Error ? e.message : String(e);
  if (/429|rate.?limit|too many requests|频繁/i.test(msg)) return 'rate-limit';
  if (/401|403|api ?key|unauthorized|鉴权|密钥/i.test(msg)) return 'auth';
  if (/timeout|timed out|aborted|超时/i.test(msg)) return 'timeout';
  if (/network|fetch|ECONN|ENOTFOUND|连接/i.test(msg)) return 'network';
  if (/JSON|parse|解析/i.test(msg)) return 'parse';
  return 'unknown';
}

/* ---------- 缓存（T-06-013..015/037/038） ---------- */

const CACHE_TTL_MS = 7 * 864e5;
const summaryCache = new Map<string, { summary: AiPageSummary; at: number }>();
let cacheSaveTimer: ReturnType<typeof setTimeout> | null = null;

function cachePath(): string {
  return path.join(app.getPath('userData'), 'ai-summary-cache.json');
}

function loadCacheFromDisk(): void {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(), 'utf-8')) as Array<[string, { summary: AiPageSummary; at: number }]>;
    const now = Date.now();
    for (const [k, v] of raw) {
      if (v && typeof v.at === 'number' && now - v.at <= CACHE_TTL_MS) {
        summaryCache.set(k, v);
      }
    }
  } catch {
    // 文件不存在或解析失败
  }
}

function scheduleCacheSave(): void {
  if (cacheSaveTimer) return;
  cacheSaveTimer = setTimeout(() => {
    cacheSaveTimer = null;
    try {
      const entries = [...summaryCache.entries()];
      fs.writeFileSync(cachePath(), JSON.stringify(entries, null, 0), 'utf-8');
    } catch {
      // 写盘失败不阻断运行
    }
  }, 2000);
}

try { loadCacheFromDisk(); } catch { /* 启动时加载失败不阻断 */ }

export function __resetSummaryCacheForTests(): void {
  summaryCache.clear();
  try { if (fs.existsSync(cachePath())) fs.unlinkSync(cachePath()); } catch {}
}

function cacheKeyOf(digest: PageDigest): string {
  return (digest.url || '').split('#')[0];
}

export function cacheGet(digest: PageDigest, now = Date.now()): AiPageSummary | null {
  const hit = summaryCache.get(cacheKeyOf(digest));
  if (!hit) return null;
  if (now - hit.at > CACHE_TTL_MS) { summaryCache.delete(cacheKeyOf(digest)); scheduleCacheSave(); return null; }
  return hit.summary;
}

function cachePut(digest: PageDigest, summary: AiPageSummary, now = Date.now()): void {
  summaryCache.set(cacheKeyOf(digest), { summary, at: now });
  if (summaryCache.size > 500) {
    const oldest = [...summaryCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) summaryCache.delete(oldest[0]);
  }
  scheduleCacheSave();
}

/* ---------- 单页/批量摘要（T-06-009/010/017/018/034/035） ---------- */

export interface UsageMeta { inChars: number; outChars: number; inTokens?: number; outTokens?: number }

export interface SummarizeResult {
  summary: AiPageSummary | null;
  reason?: ChatFailureReason | 'empty';
  usage: UsageMeta;
}

async function callSummaryLLM(
  cfg: AiSummaryConfig,
  digests: PageDigest[]
): Promise<{ raw: Record<string, unknown>; usage: UsageMeta }> {
  const messages = buildSummaryPrompt(digests);
  const res = await chat(
    {
      provider: cfg.provider,
      apiKey: cfg.apiKey,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      messages,
      temperature: 0.2,
      maxTokens: AI_MAX_TOKENS,
    }
  );
  const usage: UsageMeta = {
    inChars: messages.reduce((a, m) => a + m.content.length, 0),
    outChars: (res.text ?? '').length,
    inTokens: res.usage?.promptTokens,
    outTokens: res.usage?.completionTokens,
  };
  const obj = extractJson(res.text ?? '');
  if (!obj) throw new Error('JSON parse failed (截断或格式异常)');
  return { raw: obj, usage };
}

const byId = new Map<string, PageDigest>();

/** 单页摘要（缓存命中零成本；畸形输出→null+reason） */
export async function summarizePage(cfg: AiSummaryConfig, digest: PageDigest): Promise<SummarizeResult> {
  const emptyUsage: UsageMeta = { inChars: 0, outChars: 0 };
  const cached = cacheGet(digest);
  if (cached) return { summary: cached, usage: emptyUsage };
  byId.set(digest.digestId, digest);
  try {
    const { raw, usage } = await callSummaryLLM(cfg, [digest]);
    const arr = Array.isArray(raw.summaries) ? raw.summaries : [];
    const summary = validateSummary(arr[0], digest.digestId);
    if (!summary) return { summary: null, reason: 'empty', usage };
    cachePut(digest, summary);
    return { summary, usage };
  } catch (e) {
    return { summary: null, reason: classifyChatError(e), usage: emptyUsage };
  }
}

/** 批量摘要（≤8 页/次）：单次调用失败 → 自动降级逐页（T-06-017/018） */
export async function summarizeBatch(
  cfg: AiSummaryConfig,
  digests: PageDigest[]
): Promise<{ results: SummarizeResult[]; degraded: boolean; reason?: ChatFailureReason }> {
  const trimmed = trimDigestsForBudget(digests.slice(0, 8));
  for (const d of trimmed) byId.set(d.digestId, d);
  const results: SummarizeResult[] = [];
  let degraded = false;
  let reason: ChatFailureReason | undefined;
  try {
    const { raw, usage } = await callSummaryLLM(cfg, trimmed);
    const arr = Array.isArray(raw.summaries) ? raw.summaries : [];
    for (const d of trimmed) {
      const rawOne = arr.find((x) => (x as Record<string, unknown>)?.digestId === d.digestId) ?? arr.shift();
      const summary = validateSummary(rawOne, d.digestId);
      if (summary) cachePut(d, summary);
      results.push({ summary, reason: summary ? undefined : 'empty', usage });
    }
    return { results, degraded: false };
  } catch (e) {
    degraded = true;
    reason = classifyChatError(e);
  }
  // 降级：逐页调用（部分成功好过全失败）
  for (const d of trimmed) {
    results.push(await summarizePage(cfg, d));
  }
  return { results, degraded, reason };
}

/** 引擎取回 digest（供挂载摘要持久化，WP-08 用） */
export function getDigestById(id: string): PageDigest | undefined {
  return byId.get(id);
}

/* ---------- 会话总览（T-06-021/022） ---------- */

export interface SessionOverview {
  saw: string;
  found: string[];
  summary: string;
  relevanceCounts: Record<string, number>;
}

/** 会话级三段式总览：基于本会话各页摘要聚合，再让 AI 归纳一段 */
export async function summarizeSessionOverview(
  cfg: AiSummaryConfig,
  pageSummaries: AiPageSummary[]
): Promise<SessionOverview | null> {
  if (pageSummaries.length === 0) return null;
  const relevanceCounts: Record<string, number> = { relevant: 0, partial: 0, noise: 0 };
  for (const s of pageSummaries) relevanceCounts[s.relevance] = (relevanceCounts[s.relevance] ?? 0) + 1;
  const digestLines = pageSummaries
    .slice(0, 30)
    .map((s, i) => `${i + 1}. [${s.relevance}] ${s.saw || s.summary} ${s.found.length ? `｜发现：${s.found.join('；')}` : ''}`)
    .join('\n');
  try {
    const res = await chat({
      provider: cfg.provider,
      apiKey: cfg.apiKey,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      messages: [
        {
          role: 'system',
          content: '你是浏览会话的总结官。输入是本次浏览各页的三段式摘要列表。输出 JSON：{"saw":"本次看了什么(≤80字)","found":["重要发现≤5条"],"summary":"对获客的整体价值判断(≤100字)"}。全中文，只输出 JSON。',
        },
        { role: 'user', content: digestLines },
      ],
      temperature: 0.3,
      maxTokens: 1000,
    });
    const obj = extractJson(res.text ?? '');
    if (!obj) return null;
    return {
      saw: typeof obj.saw === 'string' ? obj.saw.slice(0, 120) : '',
      found: Array.isArray(obj.found) ? obj.found.filter((x): x is string => typeof x === 'string').slice(0, 5) : [],
      summary: typeof obj.summary === 'string' ? obj.summary.slice(0, 160) : '',
      relevanceCounts,
    };
  } catch {
    return null;
  }
}
