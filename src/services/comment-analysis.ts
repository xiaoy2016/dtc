/**
 * 评论区意向分析服务（获客专题 v0.4 · doc4/A01/A02 渲染层侧）
 *
 * 与 capture-analysis.ts 同构（常量模板 + extractJson + 类型守卫 + temperature 0.2）。
 * 输入：挖掘批次采集到的评论候选（MiningCandidate[]）
 * 输出：七类意向信号 + 双话术（公屏回复 / 私信钩子）+ 钩子建议，经 commentLead:upsert 入库。
 *
 * 信号取值域与评分基线为 doc4/A02 设计决策（ADR 级）：
 *   DirectPurchase / PriceAsk / AskRecommend / PainPoint / Compare / LocalMatch / TimeSensitive
 *   噪音：Noise-Ad / Noise-Chat（淘汰）；<40 淘汰；≥75 高意向 / 55-74 中意向。
 */

import type { ChatMessage, MiningCandidate, CommentLeadUpsertInput } from '../../electron/shared/contract';
import { chatText } from './llm';
import { extractJson } from '@/lib/utils';
import { bridge } from '@/lib/bridge';

/* ----------------------------- 提示词 ----------------------------- */

const SIGNAL_DEFS = `意向信号取值（signals 只能从以下七类中选）：
- DirectPurchase 直接求购/怎么联系/在哪买
- PriceAsk 问价/预算/多少钱
- AskRecommend 求推荐/求攻略/有没有好的
- PainPoint 痛点吐槽/装修翻车/被坑/后悔
- Compare 品牌或方案对比纠结
- LocalMatch 同城/本地/小区信号
- TimeSensitive 时效信号：近期交房/开工/急着装

以下标记为噪音（noise 取 true）：同行广告(Noise-Ad)、闲聊灌水(Noise-Chat)、纯夸赞/纯表情。`;

const HOOK_LIST = `钩子库（hook 从以下选一个最贴合的，或自定义短语）：
免费量尺 / 报价清单 / 避坑指南 / 同小区案例集`;

const OUTPUT_RULES = `输出要求（严格遵守）：
- 只输出一个 JSON 数组，不要输出任何其他文字、解释或代码块标记
- 每个元素对应输入数组的一条候选（用 index 对齐），无需任何意向的条目也要输出（noise: true）
- intentScore 0-100：求购+城市+时间线齐全 85+；明确需求 70-84；模糊意向 40-69；噪音 0-39
- suggestedReply 公屏回复：给围观者看，亲切专业口语化，自然带出钩子暗示，不含"加微信"等直白导流词，不超过 60 字
- suggestedDm 私信话术：承接私信，按语境推荐钩子并引导留联系方式，不超过 100 字
- 负面清单：禁止直白导流词（加V/加微信/威信）、绝对化承诺（全网最低/绝对环保）、夸大宣传
- summary 一句话概括客户诉求（30 字内）

JSON 数组元素格式：
{
  "index": 0,
  "noise": false,
  "intentScore": 82,
  "signals": ["AskRecommend", "LocalMatch"],
  "summary": "佛山禅城交房求全屋瓷砖推荐",
  "suggestedReply": "禅城这边刚交房的小区我们做了好几户，效果可以到店看样板，有量尺优惠活动～",
  "suggestedDm": "您好！看到您在找全屋瓷砖，方便的话发下户型面积，我给您出份免费报价清单和同小区案例～",
  "hook": "报价清单"
}`;

function buildSystemPrompt(): string {
  return `你是本地经销商门店的资深获客助理。门店主营建材家居/家装类产品（瓷砖、定制、软装等）零售与服务。

你的任务：对评论候选逐条判定装修/选购意向并生成互动话术。目标是引导用户私信沟通并留下联系方式（建联）。

${SIGNAL_DEFS}

${HOOK_LIST}

${OUTPUT_RULES}`;
}

function buildUserContent(candidates: MiningCandidate[]): string {
  const lines = candidates.map(
    (c, i) => `${i}. [${c.platform}] ${c.authorName}：${c.commentText}`
  );
  return `以下是从各平台收集的评论候选（行号即 index）：\n\n${lines.join('\n')}\n\n请逐条判定并输出 JSON 数组。`;
}

/* ----------------------------- 解析与守卫 ----------------------------- */

const VALID_SIGNALS = new Set([
  'DirectPurchase', 'PriceAsk', 'AskRecommend',
  'PainPoint', 'Compare', 'LocalMatch', 'TimeSensitive',
]);

interface AnalyzedItem {
  index?: number;
  noise?: boolean;
  intentScore?: number;
  signals?: string[];
  summary?: string;
  suggestedReply?: string;
  suggestedDm?: string;
  hook?: string;
}

/** 信号取值域守卫：非法值丢弃 */
function sanitizeSignals(signals: unknown): string[] {
  if (!Array.isArray(signals)) return [];
  return signals
    .filter((s): s is string => typeof s === 'string')
    .filter((s) => VALID_SIGNALS.has(s))
    .slice(0, 7);
}

/* ----------------------------- 主流程 ----------------------------- */

export interface AnalyzedCandidate {
  candidate: MiningCandidate;
  input: CommentLeadUpsertInput;
  /** 噪音淘汰（<40），仅供 UI 展示计数 */
  discarded: boolean;
}

/** 单批（≤30 条）分析调用 */
async function analyzeChunk(chunk: MiningCandidate[]): Promise<AnalyzedCandidate[]> {
  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: buildUserContent(chunk) },
  ];
  const raw = await chatText(messages, { temperature: 0.2 });
  const list = extractJson<AnalyzedItem[]>(raw);
  if (!Array.isArray(list)) return [];

  return chunk.map((candidate, i) => {
    const item = list.find((x) => Number(x.index) === i) ?? {};
    const score = Math.max(0, Math.min(100, Number(item.intentScore) || 0));
    const noise = item.noise === true || score < 40;
    return {
      candidate,
      discarded: noise,
      input: {
        platform: candidate.platform,
        channelAccountId: candidate.accountId ?? null,
        contentRef: candidate.contentRef,
        sourceType: candidate.sourceType,
        authorName: candidate.authorName,
        commentText: candidate.commentText,
        intentScore: score,
        intentSignals: sanitizeSignals(item.signals),
        summary: typeof item.summary === 'string' ? item.summary.trim().slice(0, 80) : '',
        suggestedReply:
          typeof item.suggestedReply === 'string' ? item.suggestedReply.trim().slice(0, 120) : '',
        suggestedDm:
          typeof item.suggestedDm === 'string' ? item.suggestedDm.trim().slice(0, 200) : '',
        hook: typeof item.hook === 'string' ? item.hook.trim().slice(0, 20) : '',
      },
    };
  });
}

export interface AnalyzeCommentsResult {
  results: AnalyzedCandidate[];
  valid: number;
  discarded: number;
}

/**
 * 对挖掘候选全自动跑 AI 意向分析（按 30 条一批分块调用）。
 * onProgress 每 完成数/总数 回调一次，供执行流时间线展示。
 */
export async function analyzeComments(
  candidates: MiningCandidate[],
  onProgress?: (done: number, total: number) => void
): Promise<AnalyzeCommentsResult> {
  const results: AnalyzedCandidate[] = [];
  const CHUNK = 30;
  let done = 0;
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const analyzed = await analyzeChunk(chunk);
    results.push(...analyzed);
    done += chunk.length;
    onProgress?.(done, candidates.length);
  }
  return {
    results,
    valid: results.filter((r) => !r.discarded).length,
    discarded: results.filter((r) => r.discarded).length,
  };
}

/** 分析结果入库（仅有效候选；commentLead:upsert 主进程聚合） */
export async function persistAnalyzed(results: AnalyzedCandidate[]): Promise<{ created: number; updated: number }> {
  const inputs = results.filter((r) => !r.discarded).map((r) => r.input);
  if (inputs.length === 0) return { created: 0, updated: 0 };
  return bridge.commentLead.upsert(inputs);
}

/* ------------------------- 截图巡航分析（v0.4.4 主通道） ------------------------- */

/**
 * 巡航截图 → 本地 OCR 文本 → AI 意向分析。
 * Prompt 融合 capture-analysis 的「评论区截图 OCR 特征理解」（昵称与评论相邻行、UI 噪音容错）
 * 与本服务双话术产出（公屏回复 / 私信钩子），一次调用完成提取 + 评分 + 话术。
 */
const SHOT_RULES = `OCR 文本特点（务必理解，避免误判）：
- 每行一条文本，行序即屏幕视觉顺序；内容交错混杂：昵称、评论文本、点赞数、时间、"回复"、"展开"、UI 按钮等噪音
- 昵称与其评论内容通常在相邻行；同一评论可能被换行拆成多行，需语义合并
- OCR 可能有错别字或截断，需上下文语义容错

意向信号取值（signals 只能从以下七类中选）：
DirectPurchase 直接求购/怎么联系 ｜ PriceAsk 问价/预算 ｜ AskRecommend 求推荐/求攻略 ｜
PainPoint 痛点吐槽/翻车/被坑 ｜ Compare 对比纠结 ｜ LocalMatch 同城/小区 ｜ TimeSensitive 近期交房/开工

钩子库（hook 选一个最贴合的）：免费量尺 / 报价清单 / 避坑指南 / 同小区案例集

输出要求（严格遵守）：
- 只输出一个 JSON 数组，不要输出任何其他文字、解释或代码块标记
- 每个元素代表一条有装修/选购意向的评论；只输出 intentScore >= 40 的条目，宁缺毋滥
- intentScore 0-100：求购+城市+时间线齐全 85+；明确需求 70-84；模糊意向 40-69
- suggestedReply 公屏回复：亲切专业口语化、给围观者看、自然带出钩子暗示，≤60 字
- suggestedDm 私信话术：按语境推荐钩子并引导留联系方式，≤100 字
- summary 一句话诉求 ≤30 字；authorName 无法识别填"未知用户"
- 负面清单：禁止"加V/加微信"直白导流、绝对化承诺、夸大宣传

JSON 元素格式：
{ "authorName": "昵称", "commentText": "评论原文", "intentScore": 82, "signals": ["AskRecommend"], "summary": "一句话诉求", "suggestedReply": "...", "suggestedDm": "...", "hook": "报价清单" }`;

interface ShotAnalyzedItem {
  authorName?: string;
  commentText?: string;
  intentScore?: number;
  signals?: string[];
  summary?: string;
  suggestedReply?: string;
  suggestedDm?: string;
  hook?: string;
}

/** 单张巡航截图分析：OCR 文本 → 结构化评论线索入库输入（shotUrl 挂为原帖链接 contentRef） */
export async function analyzeShotComments(
  ocrText: string,
  platform: string,
  shotUrl?: string
): Promise<CommentLeadUpsertInput[]> {
  if (!ocrText.trim()) return [];
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `你是本地经销商门店的资深获客助理。门店主营建材家居/家装类产品零售与服务。\n\n你的任务：从平台评论区截图的 OCR 文本中，提取有装修/选购意向的潜在客户评论，并生成互动话术（目标是引导私信并留下联系方式，即建联）。\n\n${SHOT_RULES}`,
    },
    {
      role: 'user',
      content: `以下是【${platform}】巡航截图的 OCR 文本（每行一条，按视觉顺序）：\n\n${ocrText}\n\n请提取意向评论并按规则输出 JSON 数组；若无意向条目输出 []。`,
    },
  ];
  const raw = await chatText(messages, { temperature: 0.2 });
  const list = extractJson<ShotAnalyzedItem[]>(raw);
  if (!Array.isArray(list)) return [];

  const now = new Date().toISOString();
  return list
    .map((item): CommentLeadUpsertInput | null => {
      const score = Math.max(0, Math.min(100, Number(item.intentScore) || 0));
      if (score < 40 || !item.commentText) return null;
      return {
        platform,
        sourceType: 'public',
        contentRef: shotUrl?.trim() ?? '',
        authorName: (item.authorName || '未知用户').trim().slice(0, 60),
        commentText: item.commentText.trim().slice(0, 500),
        intentScore: score,
        intentSignals: sanitizeSignals(item.signals),
        summary: typeof item.summary === 'string' ? item.summary.trim().slice(0, 80) : '',
        suggestedReply:
          typeof item.suggestedReply === 'string' ? item.suggestedReply.trim().slice(0, 120) : '',
        suggestedDm:
          typeof item.suggestedDm === 'string' ? item.suggestedDm.trim().slice(0, 200) : '',
        hook: typeof item.hook === 'string' ? item.hook.trim().slice(0, 20) : '',
        logEntry: {
          at: now,
          action: 'analyze',
          detail: `截图 OCR 分析｜评分 ${score}`,
          result: '有效线索',
        },
      };
    })
    .filter((x): x is CommentLeadUpsertInput => x !== null);
}
