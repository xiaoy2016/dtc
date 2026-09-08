import type { ChatMessage } from '../../electron/shared/contract';
import { chatText } from './llm';
import { extractJson, uid } from '@/lib/utils';
import type { ExtractedLead, LeadDemand, CaptureChannel, SourcePlatform } from '@/store/capture';
import { PLATFORM_LABELS } from '@/store/capture';

/* ----------------------------- 提示词拼装 ----------------------------- */

const COMMON_RULES = `装修意向判断信号：
- 明确询价、问型号/花色/规格/多少钱
- 提到自家装修、房子、面积、户型、交房、开工、旧房翻新
- 提到城市/小区名 + 装修时间线
- 咨询铺贴效果、质量、售后、上门量尺
- 求推荐、求链接、问地址（想去看）
- 私信里主动留联系方式、询问报价/预约到店

以下视为无意向，直接忽略：纯夸赞（好看、真漂亮）、纯表情、闲聊灌水、同行互评、平台广告、"接好运"类跟风评论。

输出要求（严格遵守）：
- 只输出一个 JSON 数组，不要输出任何其他文字、解释或代码块标记
- 每个元素代表一条有意向的评论/留言/私信
- 只输出 intentScore >= 40 的条目，宁缺毋滥
- intentScore 取值 0-100：询价+城市+时间线齐全 85+；明确需求 70-84；模糊意向 40-69
- demand 各字段从文本推断，推不出的字段直接省略，不要编造
- suggestedReply：亲切、专业、口语化中文，自然带出邀约动作（到店看样板/私信发报价/上门量尺），不超过 80 字
- authorName 无法识别时填 "未知用户"

JSON 数组元素格式：
{
  "authorName": "评论用户昵称",
  "rawContent": "评论/留言/私信原文",
  "intentScore": 88,
  "intentLevel": "High",
  "signals": ["询价", "明确城市"],
  "demand": { "style": "奶油风", "space": "全屋", "budgetRange": "10-15万", "timeline": "下半年", "city": "佛山" },
  "suggestedReply": "您好～奶油风全屋我们刚做完佛山碧桂园的案例，效果您可以到店看样板，方便留个联系方式给您发报价单吗？"
}`;

/** 截图 OCR 渠道：内容来自评论区截图，含大量 UI 噪音 */
const SCREENSHOT_GUIDE = `OCR 文本特点（务必理解，避免误判）：
- 每行一条文本，行序即屏幕视觉顺序（自上而下）
- 内容交错混杂：用户昵称、评论文本、点赞数、回复数、时间、"展开"、"作者"等 UI 噪音
- 昵称与其评论内容通常在相邻行
- OCR 可能有错别字或被截断，需结合上下文语义容错`;

/** 直接粘贴文本渠道：内容来自复制的评论 / 私信 / 留言，结构较干净但形式多样 */
const TEXT_GUIDE = `粘贴文本特点（务必理解，避免误判）：
- 内容可能是评论区复制的多条评论、公众号留言、或与客户的私信对话记录
- 评论区文本通常是"昵称 + 评论内容"交替；私信对话通常是多轮一来一回，需区分哪句是客户说的
- 客户在私信里的提问、留电话/微信、问报价、约量尺都属于高意向信号
- 可能夹杂复制时带入的时间、点赞数、"回复"、系统提示等无关文字，需自行过滤
- 同一客户的多轮发言应合并理解为一条线索，rawContent 汇总其核心诉求`;

function buildSystemPrompt(channel: CaptureChannel): string {
  const intro = `你是本地经销商门店的资深获客助理。门店主营建材家居/家装类产品（如瓷砖、定制、软装、建材等）的零售与服务。

你的任务：从${channel === 'text' ? '各内容渠道收集的文本' : '短视频平台评论区截图的 OCR 文本'}中，识别出有装修/选购意向的潜在客户。`;
  const guide = channel === 'text' ? TEXT_GUIDE : SCREENSHOT_GUIDE;
  return `${intro}\n\n${guide}\n\n${COMMON_RULES}`;
}

function buildUserContent(text: string, channel: CaptureChannel, platform: SourcePlatform): string {
  const platformLabel = PLATFORM_LABELS[platform] ?? '该平台';
  if (channel === 'text') {
    return `以下是从【${platformLabel}】收集的文本内容（评论 / 留言 / 私信，行序即阅读顺序）：\n\n${text}\n\n请识别其中有装修/购砖意向的潜在客户，按规则输出 JSON 数组。若无任何有意向的条目，输出 []。`;
  }
  return `以下是【${platformLabel}】评论区截图的 OCR 文本（每行一条，已按视觉顺序排列）：\n\n${text}\n\n请识别其中有装修/购砖意向的潜在客户，按规则输出 JSON 数组。若无任何有意向的条目，输出 []。`;
}

/* ------------------------------- 主流程 ------------------------------- */

export interface AnalyzedLeadDTO {
  authorName?: string;
  rawContent?: string;
  intentScore?: number;
  intentLevel?: string;
  signals?: string[];
  demand?: LeadDemand;
  suggestedReply?: string;
}

export interface AnalyzeOptions {
  /** 输入渠道，默认截图 OCR */
  channel?: CaptureChannel;
  /** 内容来源平台，帮助模型理解语境 */
  platform?: SourcePlatform;
}

/** 对采集到的文本跑 AI 意向分析，返回结构化的潜在客户列表（截图 OCR / 粘贴文本通用） */
export async function analyzeContent(
  text: string,
  options: AnalyzeOptions = {}
): Promise<ExtractedLead[]> {
  const channel: CaptureChannel = options.channel ?? 'screenshot';
  const platform: SourcePlatform = options.platform ?? 'ShortVideo';

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(channel) },
    { role: 'user', content: buildUserContent(text, channel, platform) },
  ];

  const raw = await chatText(messages, { temperature: 0.2 });
  const list = extractJson<AnalyzedLeadDTO[]>(raw);
  if (!Array.isArray(list)) return [];

  return list
    .map((l): ExtractedLead => {
      const score = Number(l.intentScore) || 0;
      const level: ExtractedLead['intentLevel'] =
        l.intentLevel === 'High' || l.intentLevel === 'Medium' || l.intentLevel === 'Low'
          ? l.intentLevel
          : score >= 75
            ? 'High'
            : score >= 55
              ? 'Medium'
              : 'Low';
      return {
        id: uid('lead'),
        authorName: (l.authorName || '未知用户').trim().slice(0, 30),
        rawContent: (l.rawContent || '').trim(),
        intentScore: score,
        intentLevel: level,
        signals: Array.isArray(l.signals) ? l.signals.slice(0, 6) : [],
        demand: l.demand ?? {},
        suggestedReply: (l.suggestedReply || '').trim(),
        saved: false,
      };
    })
    .filter((l) => l.rawContent && l.intentScore >= 40);
}

/** 截图 OCR 文本分析（等价于 analyzeContent 的截图渠道） */
export function analyzeOcrText(ocrText: string, platform: SourcePlatform = 'ShortVideo') {
  return analyzeContent(ocrText, { channel: 'screenshot', platform });
}
