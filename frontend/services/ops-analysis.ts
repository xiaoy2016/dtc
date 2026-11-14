import { chatText } from './llm';
import { extractJson } from '@/lib/utils';
import type { ScheduleItem } from '@/types';
import { useSettingsStore } from '@/store/settings';

export interface OpsReview {
  summary: string;
  highlights: string[];
  problems: string[];
  suggestions: { platform: string; direction: string; reason: string }[];
}

/**
 * AI 周复盘：把本周真实排期与效果数据交给模型，
 * 输出亮点 / 问题 / 下周方向建议，反哺「内容规划」。
 */
export async function generateOpsReview(items: ScheduleItem[]): Promise<OpsReview> {
  const industry = useSettingsStore.getState().settings.industry || '通用行业';
  const published = items.filter((i) => i.status === 'Published');
  const data = published.map((i) => ({
    platform: i.platform,
    type: i.type,
    title: i.title,
    exposure: i.exposure ?? 0,
    clicks: i.clicks ?? 0,
    leads: i.leadsCaptured ?? 0,
  }));

  const system = `你是一位高级自媒体运营专家，拥有十年以上内容运营与增长实战经验，擅长通过数据诊断内容策略问题并给出可落地的优化方向。

你服务的客户所属行业：${industry}，通过抖音、视频号、公众号做内容获客，最终目标是留资线索（用户咨询价格、案例、到店等意向行为）。

分析运营数据时注意：
- 关注留资转化率（留资数/点击量）而非单纯曝光，结合行业客单价与决策周期判断线索质量
- 结合平台特性判断（抖音重曝光拉新、公众号粉丝精准、视频号依托本地社交传播）
- 数据为零的内容说明刚发布或缺数据，不要批评
- 建议必须贴合${industry}行业的用户场景，可落地执行

输出严格 JSON，格式：
{
  "summary": "一句话总评本周运营（50字内）",
  "highlights": ["亮点1", "亮点2"],
  "problems": ["问题1", "问题2"],
  "suggestions": [
    { "platform": "TikTok", "direction": "下周建议的内容方向", "reason": "依据" }
  ]
}
只输出 JSON，不要其他文字。highlights/problems 各 2-3 条，suggestions 2-4 条。`;

  const raw = await chatText(
    [
      { role: 'system', content: system },
      {
        role: 'user',
        content: `本周已发布内容数据（JSON）：\n${JSON.stringify(data, null, 2)}\n\n另有 ${items.filter((i) => i.status === 'Planned').length} 条内容待发布。请复盘并给出下周建议。`,
      },
    ],
    { temperature: 0.4 }
  );

  const review = extractJson<Partial<OpsReview>>(raw);
  return {
    summary: review.summary ?? '',
    highlights: Array.isArray(review.highlights) ? review.highlights.slice(0, 4) : [],
    problems: Array.isArray(review.problems) ? review.problems.slice(0, 4) : [],
    suggestions: Array.isArray(review.suggestions)
      ? review.suggestions.filter((s) => s?.platform && s?.direction).slice(0, 4)
      : [],
  };
}
