import type { ChatMessage } from '../../electron/shared/contract';
import { chatText } from './llm';
import { extractJson, uid } from '@/lib/utils';
import type { ExtractedLead, LeadDemand } from '@/store/capture';

/* ----------------------------- 提示词拼装 ----------------------------- */

const MINING_RULES = `B 端客户线索挖掘约束（严格遵守）：

挖掘目标：
- 主要面向 B 端客户（企业、机构、工作室、工程方、装修公司、设计公司、经销商、采购方等）
- 围绕门店主营建材家居/家装类产品（瓷砖、定制、软装、建材等）的批发、工程、集采、合作需求
- 每条线索须为真实可能的 B 端采购/合作场景，而非 C 端零售散客

客户类型示例（signals 可标注）：
- 装修公司/装饰企业（工程集采、长期供货）
- 设计工作室/独立设计师（带单返点、样板合作）
- 房产/物业/工装项目方（大批量工程砖、地石砖）
- 经销商/分销商（区域代理、补货调货）
- 酒店/餐饮/办公空间采购（工程定制、规格批量）
- 市政/园林/市政工程（户外砖、广场砖）
- 异业联盟/建材联盟（联合促销、资源共享）

意向判断信号：
- 明确工程量、项目地址、开工时间、采购品类、规格、数量
- 提到公司/项目名 + 采购需求 + 时间线
- 咨询批发价、代理政策、工程价、账期、样板
- 寻源、找供应商、找厂家、招标、比价、走量
- 提到合作模式：长期供货、带单分润、区域代理、工程备案

去重约束（关键）：
- 已存在客户名单中的企业名/联系人/项目名不得重复生成
- 与已存在客户名称高度相似（同音、简称、别名）的视为重复，须剔除
- 若生成结果与已存在名单冲突，宁缺毋滥，不要硬凑

输出要求（严格遵守）：
- 只输出一个 JSON 数组，不要输出任何其他文字、解释或代码块标记
- 每个元素代表一条 B 端潜在客户线索
- 只输出 intentScore >= 60 的条目（B 端门槛高于 C 端）
- intentScore 取值 0-100：工程量+项目地址+时间线齐全 85+；明确采购需求 70-84；模糊合作意向 60-69
- demand 各字段从场景推断，推不出的字段直接省略，不要编造
- suggestedReply：专业、商务、简洁中文，自然带出商务邀约（寄样板/报工程价/上门洽谈/到厂参观），不超过 100 字
- authorName 为企业名/项目名/联系人（B 端以单位或项目称谓为主，避免个人昵称）

JSON 数组元素格式：
{
  "authorName": "XX装饰工程公司",
  "rawContent": "佛山某工装项目需采购 800x800 工程砖 5000㎡，9 月开工，寻源头厂家报工程价",
  "intentScore": 88,
  "intentLevel": "High",
  "signals": ["工装集采", "工程砖", "5000㎡", "9月开工"],
  "demand": { "style": "工程砖", "space": "工装地面", "budgetRange": "工程价", "timeline": "9月", "city": "佛山" },
  "suggestedReply": "您好，我们在佛山有自有工厂与工程砖产线，800x800 工程砖可日产 3000㎡，支持寄样板与上门洽谈，工程价已发您私信，方便留个对接人联系方式吗？"
}`;

function buildMiningSystemPrompt(): string {
  const intro = `你是本地经销商门店的资深 B 端获客顾问。门店主营建材家居/家装类产品（如瓷砖、定制、软装、建材等）的批发、工程、集采与服务。

你的任务：基于用户给出的行业、地区、关键词等线索条件，主动挖掘可能存在采购/合作意向的 B 端客户（而非 C 端零售散客），并剔除已存在的客户。`;
  return `${intro}\n\n${MINING_RULES}`;
}

function buildMiningUserContent(params: MiningParams, existingNames: string[]): string {
  const conditions: string[] = [];
  if (params.industry) conditions.push(`目标行业/领域：${params.industry}`);
  if (params.region) conditions.push(`目标地区：${params.region}`);
  if (params.keywords) conditions.push(`关键词/产品线索：${params.keywords}`);
  if (params.customerType) conditions.push(`客户类型偏好：${params.customerType}`);
  conditions.push(`期望挖掘数量：${params.quantity} 条左右`);

  const dedupBlock =
    existingNames.length > 0
      ? `\n\n已存在客户名单（严禁重复，须剔除同名/近似名）：\n${existingNames.map((n) => `- ${n}`).join('\n')}`
      : '\n\n（当前线索池为空，无去重约束）';

  return `请按以下条件挖掘 B 端客户线索：\n${conditions.join('\n')}${dedupBlock}\n\n请严格按规则输出 JSON 数组。若无可行的 B 端线索，输出 []。`;
}

/* ------------------------------- 主流程 ------------------------------- */

export interface MiningParams {
  /** 目标行业/领域，如 "建材", "装修公司", "工程采购" */
  industry: string;
  /** 目标地区，如 "佛山", "广州" */
  region: string;
  /** 关键词/产品线索，如 "瓷砖采购", "工程订单", "代理" */
  keywords: string;
  /** 客户类型偏好，如 "装修公司", "设计工作室", "经销商" */
  customerType: string;
  /** 期望挖掘数量 */
  quantity: number;
}

export interface MinedLeadDTO {
  authorName?: string;
  rawContent?: string;
  intentScore?: number;
  intentLevel?: string;
  signals?: string[];
  demand?: LeadDemand;
  suggestedReply?: string;
}

/**
 * AI 挖掘 B 端客户线索。
 * @param params 挖掘条件
 * @param existingNames 已存在客户名单（用于去重约束）
 */
export async function mineLeads(
  params: MiningParams,
  existingNames: string[] = []
): Promise<ExtractedLead[]> {
  const messages: ChatMessage[] = [
    { role: 'system', content: buildMiningSystemPrompt() },
    { role: 'user', content: buildMiningUserContent(params, existingNames) },
  ];

  const raw = await chatText(messages, { temperature: 0.4 });
  const list = extractJson<MinedLeadDTO[]>(raw);
  if (!Array.isArray(list)) return [];

  return list
    .map((l): ExtractedLead => {
      const score = Number(l.intentScore) || 0;
      const level: ExtractedLead['intentLevel'] =
        l.intentLevel === 'High' || l.intentLevel === 'Medium' || l.intentLevel === 'Low'
          ? l.intentLevel
          : score >= 75
            ? 'High'
            : score >= 60
              ? 'Medium'
              : 'Low';
      return {
        id: uid('mine'),
        authorName: (l.authorName || '未知企业').trim().slice(0, 40),
        rawContent: (l.rawContent || '').trim(),
        intentScore: score,
        intentLevel: level,
        signals: Array.isArray(l.signals) ? l.signals.slice(0, 6) : [],
        demand: l.demand ?? {},
        suggestedReply: (l.suggestedReply || '').trim(),
        saved: false,
      };
    })
    .filter((l) => l.rawContent && l.intentScore >= 60);
}
