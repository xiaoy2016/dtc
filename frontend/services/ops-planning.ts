import { chatText } from './llm';
import { extractJson } from '@/lib/utils';
import type { ScheduleItem, OpsPlan, OpsTopic, ContentPlatform, CalendarViewMode } from '@/types';
import { addDays, todayStr } from '@/store/online-ops';
import { useSettingsStore } from '@/store/settings';
import type { OpsReview } from './ops-analysis';
import { PLATFORM_LABEL } from '@/components/online-ops/shared-constants';

/** 获取系统当前配置的行业（进入系统时选择） */
function getIndustry(): string {
  return useSettingsStore.getState().settings.industry || '通用行业';
}

/** 本次规划的业务条件（仅规划时填写，不落库） */
export interface PlanConditions {
  /** 主推产品/服务，如「全屋定制套餐」 */
  mainProducts?: string;
  /** 目标客群画像，如「25-40 岁新房装修人群」 */
  audience?: string;
  /** 活动节点/促销安排，如「国庆大促 10.1-10.7」 */
  promotions?: string;
}

export interface OpsPlanOptions {
  /** 规划起始日（默认今天），YYYY-MM-DD */
  planStart?: string;
  /** 规划跨度：单日 / 一周 / 一月（通常跟随日历当前视图） */
  planSpan?: CalendarViewMode;
  /** 本次规划参考的业务条件 */
  conditions?: PlanConditions;
}

/** 各跨度的天数与"填满"该跨度所需的选题数量要求 */
const SPAN_CONFIG: Record<CalendarViewMode, { days: number; topicReq: string; spanText: string }> = {
  day: {
    days: 1,
    topicReq: '为每个平台各生成 1 个内容选题（共 3 条，全部当天发布，各平台建议时间错开）',
    spanText: '单日',
  },
  week: {
    days: 7,
    topicReq: '生成足够填满 7 天的选题：每天至少 1 条内容，三个平台轮换分布（参考总量：抖音 3 条、视频号 2 条、公众号 2 条，共 7 条）',
    spanText: '一周',
  },
  month: {
    days: 30,
    topicReq: '生成足够填满整月的选题：平均每天 1 条（总量约 28-31 条），三个平台均衡分布，并注意节奏编排（月初蓄水铺垫、月中冲量、月末转化促单）',
    spanText: '一个月',
  },
};

/**
 * 智客飞轮 —— AI 运营任务规划（自适应）。
 *
 * - 有运营数据：先分析数据规律（平台表现 / 内容类型 / 留资转化），数据驱动生成计划
 * - 无运营数据（冷启动）：自动规划阶段性运营目标，再生成首期内容计划
 * - 规划起始时间与跨度跟随日历当前选择（planStart / planSpan）
 */
export async function generateOpsPlan(
  items: ScheduleItem[],
  review?: OpsReview | null,
  options: OpsPlanOptions = {}
): Promise<OpsPlan> {
  const industry = getIndustry();
  const span = options.planSpan ?? 'week';
  const spanCfg = SPAN_CONFIG[span];

  const published = items.filter((i) => i.status === 'Published');
  const planned = items.filter((i) => i.status === 'Planned');
  /** 是否有真实效果数据（已发布且录入过指标） */
  const hasMetrics = published.some((i) => (i.exposure ?? 0) > 0 || (i.clicks ?? 0) > 0 || (i.leadsCaptured ?? 0) > 0);

  /* 计算规划周期：以今天（或指定起始日）为起点，按跨度填满 */
  const startDate = options.planStart ?? todayStr();
  const endDate = addDays(startDate, spanCfg.days - 1);

  const dataForAI = published.map((i) => ({
    platform: PLATFORM_LABEL[i.platform] ?? i.platform,
    title: i.title,
    type: i.type === 'Video' ? '短视频' : '图文',
    exposure: i.exposure ?? 0,
    clicks: i.clicks ?? 0,
    leads: i.leadsCaptured ?? 0,
    leadRate: i.clicks ? (((i.leadsCaptured ?? 0) / i.clicks) * 100).toFixed(1) + '%' : '0%',
  }));

  const reviewContext = review
    ? `\n\n上周 AI 复盘结论：
- 总评：${review.summary}
- 亮点：${review.highlights.join('；')}
- 问题：${review.problems.join('；')}
- 建议方向：${review.suggestions.map((s) => `${PLATFORM_LABEL[s.platform as ContentPlatform] ?? s.platform}: ${s.direction}`).join('；')}`
    : '';

  /* 业务条件：仅本次规划生效，选题方向必须与其匹配 */
  const conditionLines = [
    options.conditions?.mainProducts
      ? `- 主推产品/服务：${options.conditions.mainProducts}（选题优先围绕主推产品设计种草与转化路径）`
      : '',
    options.conditions?.audience
      ? `- 目标客群画像：${options.conditions.audience}（选题角度与话术贴合该人群的真实关注点）`
      : '',
    options.conditions?.promotions
      ? `- 活动节点/促销：${options.conditions.promotions}（规划期内需安排对应活动类内容承接转化）`
      : '',
  ].filter(Boolean);
  const conditionContext = conditionLines.length
    ? `\n\n## 本期运营条件（业务输入，选题必须匹配）\n${conditionLines.join('\n')}\n未提供的条件按行业通用打法处理。`
    : '';

  const system = `你是一位高级自媒体运营专家，拥有十年以上内容运营与增长实战经验，精通抖音、视频号、公众号三大平台的内容策略、流量分发机制与获客转化打法，擅长以数据驱动的方式做内容规划。

你服务的客户所属行业：${industry}。请始终围绕该行业的真实消费场景、目标用户痛点与购买决策链路做规划，内容选题必须贴合行业实际。

${hasMetrics ? `## 任务：数据驱动的运营计划
系统提供了上一周期的运营数据。请：
1. 先分析数据规律：哪些平台/内容类型曝光高、哪些留资率高，哪些方向低效
2. 优先放大高效方向、收缩低效方向，给出本期运营计划
3. 每条选题的推荐理由必须引用数据依据` : `## 任务：冷启动规划
系统暂无运营数据（新账号/新业务冷启动）。请：
1. 先制定本周期 2-3 条清晰的阶段性运营目标（如：建立内容框架、测试 3 类内容方向、积累初始曝光与首批留资线索），目标要具体、可衡量
2. 再围绕目标排出第一期内容计划，选题覆盖不同内容方向以便测试
3. 每条选题给出冷启动策略依据（为什么先发这条）`}

## 规划周期
本次规划周期为${spanCfg.spanText}：${startDate} 至 ${endDate}。所有选题的发布安排必须落在该周期内，不要超出。
${conditionContext}
## 输出要求
1. 提炼一个本期运营主题，贴近行业消费场景与当下季节/促销节点
2. ${spanCfg.topicReq}，标题要求：
   - 目标用户一看就懂，不用行业黑话
   - 有吸引力，带数字、悬念或利益点
   - 贴合行业真实场景
3. 方向分类从以下选一：场景案例、干货教程、产品展示、优惠活动、热点结合、知识科普
4. 建议合适的发布时间（参考各平台流量高峰：抖音/视频号晚间 18-21 点、公众号早间或午间）

输出严格 JSON：
{
  "theme": "本期主题",
  "themeDescription": "主题说明（为什么选这个主题，30字内）",
  "goals": ["运营目标1", "运营目标2"],
  "platformPlans": [
    {
      "platform": "TikTok",
      "weeklyTarget": 2,
      "topics": [
        {
          "title": "内容标题",
          "category": "场景案例",
          "reason": "推荐理由",
          "suggestedTime": "18:00"
        }
      ]
    }
  ]
}

platform 必须是以下之一：TikTok, WeChatChannels, OfficialAccount
goals 是本周期运营目标（冷启动时为阶段性目标，有数据时为基于数据的优化目标）
只输出 JSON，不要其他文字。`;

  const raw = await chatText(
    [
      { role: 'system', content: system },
      {
        role: 'user',
        content: hasMetrics
          ? `上一周期已发布内容数据：\n${JSON.stringify(dataForAI, null, 2)}\n\n另有 ${planned.length} 条内容待发布。${reviewContext}\n\n请为${spanCfg.spanText}（${startDate} 至 ${endDate}）制定运营计划。`
          : `当前为冷启动阶段：暂无已发布内容及效果数据，另有 ${planned.length} 条待发布排期。\n\n请先规划本期运营目标，再为${spanCfg.spanText}（${startDate} 至 ${endDate}）生成内容计划。`,
      },
    ],
    // 整月规划选题量大，需要更大的输出空间
    { temperature: 0.6, ...(span === 'month' ? { maxTokens: 8192 } : {}) }
  );

  const partial = extractJson<Partial<OpsPlan>>(raw);

  const platformPlans = (partial.platformPlans ?? [])
    .filter((p) => p?.platform && p?.topics?.length)
    .map((p) => ({
      platform: p.platform as ContentPlatform,
      weeklyTarget: p.weeklyTarget ?? p.topics.length,
      topics: (p.topics ?? [])
        .filter((t) => t?.title)
        .map((t) => ({
          title: t.title,
          category: t.category ?? '场景案例',
          reason: t.reason ?? '',
          suggestedTime: t.suggestedTime ?? '10:00',
        })),
    }));

  return {
    weekStart: startDate,
    span,
    theme: partial.theme ?? '本期运营计划',
    themeDescription: partial.themeDescription ?? '',
    ...(Array.isArray(partial.goals) && partial.goals.length
      ? { goals: partial.goals.filter((g) => typeof g === 'string' && g.trim()).slice(0, 4) }
      : {}),
    platformPlans,
    generatedAt: new Date().toISOString(),
    basedOnReview: !!review,
  };
}

/** 将 OpsPlan 转换为排期条目，用于一键写入日历 */
export function planToScheduleItems(plan: OpsPlan): Omit<ScheduleItem, 'id'>[] {
  const items: Omit<ScheduleItem, 'id'>[] = [];
  const span = plan.span ?? 'week';
  const spanDays = SPAN_CONFIG[span].days;

  // 收集所有选题并按"轮询"方式均匀分布到规划周期内
  // 这样每天都会有不同平台的内容，避免某天密集某天空闲
  const allTopics: { platform: ContentPlatform; topic: OpsTopic }[] = [];
  for (const pp of plan.platformPlans) {
    for (const topic of pp.topics) {
      allTopics.push({ platform: pp.platform, topic });
    }
  }

  allTopics.forEach((entry, idx) => {
    // 单日规划全部落在同一天；多日规划按天依次铺开
    const dayOffset = spanDays === 1 ? 0 : idx % spanDays;
    // 公众号 / 小红书默认为图文，其余平台默认为短视频
    const contentType =
      entry.platform === 'OfficialAccount' || entry.platform === 'RedNote'
        ? 'Article' as const
        : 'Video' as const;
    items.push({
      date: addDays(plan.weekStart, dayOffset),
      platform: entry.platform,
      title: entry.topic.title,
      type: contentType,
      status: 'Planned',
      time: entry.topic.suggestedTime || '10:00',
    });
  });

  return items;
}
