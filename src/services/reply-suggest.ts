/**
 * 回复匹配与需求推测服务（获客执行台 v1.0 · doc5）
 *
 * 功能 1 · 找到合适的评论回复：对单条评论线索一次调用产出 3 条不同风格话术
 *   （亲切街坊 / 专业顾问 / 钩子引导），经本地负面词守卫过滤。
 * 功能 2 · 需求推测：从评论推测客户需求（类型/紧急度/预算线索/城市线索/建议动作/钩子）。
 *
 * 与 comment-analysis.ts 同构：常量模板 + extractJson + 类型守卫 + temperature 0.2。
 * LLM 不可用时降级为本地模板兜底（功能不中断）。
 */
import type { ChatMessage, CommentLeadRecord, DemandCard } from '../../electron/shared/contract';
import { chatText } from './llm';
import { extractJson } from '@/lib/utils';
import { PUBLIC_PLATFORM_LABELS } from '@/lib/labels';

/* ----------------------------- 负面词守卫（本地） ----------------------------- */

/** 与主进程 negative-list 同源的渲染层本地负面词（直白导流 / 绝对化承诺 / 夸大宣传） */
const NEGATIVE_WORDS = [
  '加v', '加V', '加vx', '加VX', '加微信', '加微', '威信', '私聊我',
  '全网最低', '绝对环保', '绝对零甲醛', '第一品牌', '零差评',
  '保证成交', '保证效果', '百分百',
];

/** 拉丁短词（wx/vx/weixin/wechat）用词边界匹配：避免 "like this" 类无关子串误报 */
const NEGATIVE_LATIN = /\b(?:wx|vx|weixin|wechat)\b/i;

/** 返回命中的负面词列表（空数组 = 守卫通过） */
export function guardReply(text: string): string[] {
  const hits = NEGATIVE_WORDS.filter((w) => text.includes(w));
  if (NEGATIVE_LATIN.test(text)) hits.push('wx/vx');
  return hits;
}

/* ----------------------------- 功能 1 · 回复匹配 ----------------------------- */

const REPLY_SYSTEM_PROMPT = `你是本地经销商门店的资深获客助理。门店主营建材家居/家装类产品（瓷砖、定制、软装等）零售与服务。

你的任务：针对一条评论区意向评论，匹配 3 条不同风格的公屏回复话术，帮门店自然触达该用户与围观人群：
1. friendly 亲切街坊风：口语化、像同小区邻居/老店主搭话
2. professional 专业顾问风：给专业建议切入，体现懂行
3. hook 钩子引导风：自然带出利益点（免费量尺/报价清单/避坑指南/同小区案例），引导私信

硬性规则：
- 每条不超过 60 字；不含"加微信/加V/威信"等直白导流词；不绝对化承诺（全网最低/绝对环保）；不夸大
- 回复要贴合评论语境（提到的城市/小区/痛点/问题要承接）
- 只输出一个 JSON 对象，不要输出任何其他文字或代码块标记

JSON 格式：
{ "replies": [ { "style": "friendly", "text": "..." }, { "style": "professional", "text": "..." }, { "style": "hook", "text": "..." } ] }`;

interface RawReplyItem {
  style?: string;
  text?: string;
}

export interface ReplySuggestion {
  style: 'friendly' | 'professional' | 'hook';
  styleLabel: string;
  text: string;
  /** 本地负面词守卫命中（非空数组时 UI 提示编辑后使用） */
  guardHits: string[];
}

const STYLE_LABELS: Record<string, string> = {
  friendly: '亲切街坊',
  professional: '专业顾问',
  hook: '钩子引导',
};

/** LLM 不可用时的本地模板兜底（贴合评论关键词的通用话术） */
function fallbackReplies(lead: CommentLeadRecord): ReplySuggestion[] {
  const topic = lead.summary || lead.commentText.slice(0, 20);
  const templates: Array<ReplySuggestion['style']> = ['friendly', 'professional', 'hook'];
  return templates.map((style) => {
    const text =
      style === 'friendly'
        ? `您好，${topic}这块我们店做了不少，经验还算足，有问题随时问我～`
        : style === 'professional'
          ? `关于${topic}，建议先看工艺和售后，选材其次。可以详细说说您的需求，我帮您分析下。`
          : `我们整理了一份${topic}的避坑清单和案例，需要的话私信我发您参考～`;
    return { style, styleLabel: STYLE_LABELS[style], text, guardHits: guardReply(text) };
  });
}

/** 单条评论 → 3 条风格化回复建议（失败降级模板兜底，不抛错） */
export async function suggestReplies(lead: CommentLeadRecord): Promise<ReplySuggestion[]> {
  const platformLabel = PUBLIC_PLATFORM_LABELS[lead.platform] ?? lead.platform;
  const messages: ChatMessage[] = [
    { role: 'system', content: REPLY_SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        `平台：${platformLabel}`,
        `作者：${lead.authorName}`,
        `评论：「${lead.commentText}」`,
        lead.summary ? `AI 诉求摘要：${lead.summary}` : '',
        lead.hook ? `推荐钩子：${lead.hook}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
  try {
    const raw = await chatText(messages, { temperature: 0.3 });
    const parsed = extractJson<{ replies?: RawReplyItem[] }>(raw);
    const replies = parsed?.replies;
    if (!Array.isArray(replies) || replies.length === 0) return fallbackReplies(lead);
    const out = replies
      .slice(0, 3)
      .map((r, i): ReplySuggestion | null => {
        const text = typeof r.text === 'string' ? r.text.trim().slice(0, 120) : '';
        if (!text) return null;
        const style = (['friendly', 'professional', 'hook'] as const)[i];
        return {
          style,
          styleLabel: STYLE_LABELS[r.style ?? ''] ?? STYLE_LABELS[style],
          text,
          guardHits: guardReply(text),
        };
      })
      .filter((x): x is ReplySuggestion => x !== null);
    return out.length ? out : fallbackReplies(lead);
  } catch {
    return fallbackReplies(lead);
  }
}

/* ----------------------------- 功能 2 · 需求推测 ----------------------------- */

const DEMAND_SYSTEM_PROMPT = `你是本地经销商门店的资深获客助理。门店主营建材家居/家装类产品零售与服务。

你的任务：从一条评论推测该用户是否存在真实需求，输出结构化需求卡供门店决定是否跟进：
- demandType：需求类型短语（如 求购全屋瓷砖 / 问价预算 / 翻新避坑 / 对比纠结）
- urgency：紧急度 high/medium/low（近期交房开工=high，明确需求=medium，泛咨询=low）
- budgetHint：预算线索（评论未提及则空字符串）
- cityHint：城市/小区线索（未提及则空字符串）
- nextAction：建议跟进动作一句话（如 私信发同小区案例引导留联系方式）
- hook：推荐钩子（免费量尺/报价清单/避坑指南/同小区案例集 或自定义短语）

只输出一个 JSON 对象，不要输出任何其他文字或代码块标记。

JSON 格式：
{ "demandType": "...", "urgency": "medium", "budgetHint": "...", "cityHint": "...", "nextAction": "...", "hook": "..." }`;

function sanitizeDemandCard(item: Record<string, unknown>): DemandCard {
  const urgencyRaw = String(item.urgency ?? 'low');
  const urgency = urgencyRaw === 'high' || urgencyRaw === 'medium' ? urgencyRaw : 'low';
  const str = (k: string): string =>
    typeof item[k] === 'string' ? (item[k] as string).trim().slice(0, 60) : '';
  return {
    demandType: str('demandType') || '需求待确认',
    urgency,
    budgetHint: str('budgetHint'),
    cityHint: str('cityHint'),
    nextAction: str('nextAction'),
    hook: str('hook'),
  };
}

/** 本地启发式需求推测兜底（无 LLM / 解析失败时，不抛错） */
function fallbackDemand(lead: CommentLeadRecord): DemandCard {
  const t = lead.commentText;
  const has = (words: string[]): boolean => words.some((w) => t.includes(w));
  const cityHint =
    lead.intentSignals.includes('LocalMatch')
      ? '评论含同城/小区信号（详情见评论原文）'
      : '';
  return {
    demandType: lead.summary || '需求待确认',
    urgency: has(['急', '马上', '交房', '开工', '下个月', '最近'])
      ? 'high'
      : lead.intentScore >= 70
        ? 'medium'
        : 'low',
    budgetHint: has(['预算', '多少钱', '价格', '报价']) ? '评论涉及价格/预算' : '',
    cityHint,
    nextAction:
      lead.suggestedDm || '私信承接需求，引导留联系方式',
    hook: lead.hook || '报价清单',
  };
}

/** 单条评论 → 需求推测卡（失败降级本地启发式，不抛错） */
export async function inferDemand(lead: CommentLeadRecord): Promise<DemandCard> {
  const platformLabel = PUBLIC_PLATFORM_LABELS[lead.platform] ?? lead.platform;
  const messages: ChatMessage[] = [
    { role: 'system', content: DEMAND_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `平台：${platformLabel}\n评论：「${lead.commentText}」\n${lead.summary ? `AI 摘要：${lead.summary}\n` : ''}意向信号：${lead.intentSignals.join('/') || '无'}\n意向评分：${lead.intentScore}`,
    },
  ];
  try {
    const raw = await chatText(messages, { temperature: 0.2 });
    const parsed = extractJson<Record<string, unknown>>(raw);
    if (!parsed || typeof parsed !== 'object') return fallbackDemand(lead);
    return sanitizeDemandCard(parsed);
  } catch {
    return fallbackDemand(lead);
  }
}
