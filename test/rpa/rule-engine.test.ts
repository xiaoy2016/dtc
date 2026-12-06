/**
 * 规则引擎回归测试（v13.0-T1 门禁重建）
 *
 * 被测：packages/comment-rpa/src/rule-engine.ts（纯函数，确定性打分）
 * 目的：锁住打分算法语义 —— 同信号多词取最高一次、噪声按条数惩罚、clamp、分级阈值、
 *       命中原因格式化。这些语义被 MCP 工具链与人工复核 UI 依赖，回归不容破坏。
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RULE_CONFIG,
  SIGNAL_LABELS,
  formatHitReasons,
  scoreComment,
  toGrade,
  type RuleConfig,
} from '../../packages/comment-rpa/src/rule-engine';

/** 最小规则配置（测试专用，阈值醒目便于断言） */
const cfg: RuleConfig = {
  rules: [
    { signal: 'PriceAsk', keywords: ['多少钱', '价格'], weight: 25 },
    { signal: 'LocalMatch', keywords: ['本地', '上门'], weight: 10 },
    { signal: 'Noise', keywords: ['加微信', '代发'], weight: 0 },
  ],
  noisePenalty: 40,
  thresholds: { high: 55, medium: 30, low: 10 },
  maxScore: 100,
};

describe('scoreComment 打分', () => {
  it('单一信号命中：得分 = 该信号权重（25 分落在 low 档）', () => {
    const r = scoreComment('请问多少钱', cfg);
    expect(r.score).toBe(25);
    expect(r.grade).toBe('low');
    expect(r.hits).toEqual([{ signal: 'PriceAsk', keyword: '多少钱', weight: 25 }]);
  });

  it('多信号命中：权重累加', () => {
    const r = scoreComment('本地上门报价价格谈', cfg);
    // PriceAsk(25，同信号两词只计一次) + LocalMatch(10) = 35
    expect(r.score).toBe(35);
    expect(r.grade).toBe('medium');
    expect(r.hits.filter((h) => h.signal === 'PriceAsk')).toHaveLength(1);
  });

  it('同信号多词命中只取最高一次（防堆词刷分）', () => {
    const r = scoreComment('多少钱 价格 报价', DEFAULT_RULE_CONFIG);
    expect(r.hits.filter((h) => h.signal === 'PriceAsk')).toHaveLength(1);
  });

  it('同规则噪声命中只记一次（规则内首个关键词），惩罚生效 clamp 到 0', () => {
    const r = scoreComment('加微信 代发', cfg);
    expect(r.score).toBe(0);
    expect(r.grade).toBe('irrelevant');
    expect(r.hits).toHaveLength(1); // 同一 Noise 规则多词命中只取首个
    expect(r.hits[0]).toMatchObject({ signal: 'Noise', keyword: '加微信', weight: -40 });
  });

  it('噪声 + 意向混合：意向分被惩罚抵扣', () => {
    const r = scoreComment('多少钱 加微信', cfg);
    expect(r.score).toBe(0); // 25 - 40 → clamp 0
  });

  it('无任何命中：0 分 irrelevant，无 hits', () => {
    const r = scoreComment('今天天气不错', cfg);
    expect(r).toEqual({ score: 0, grade: 'irrelevant', hits: [] });
  });

  it('归一化匹配：全角/空白/大小写不影响命中', () => {
    const r = scoreComment('多　少 钱？（全角空格+全角标点）', cfg);
    expect(r.score).toBe(25);
  });

  it('上限 clamp：多信号累加不超过 maxScore', () => {
    const r = scoreComment('多少钱 本地 上门', cfg);
    expect(r.score).toBeLessThanOrEqual(cfg.maxScore);
  });
});

describe('toGrade 分级阈值', () => {
  it('按 high/medium/low/irrelevant 边界正确分级', () => {
    expect(toGrade(55, cfg)).toBe('high');
    expect(toGrade(54, cfg)).toBe('medium');
    expect(toGrade(30, cfg)).toBe('medium');
    expect(toGrade(29, cfg)).toBe('low');
    expect(toGrade(10, cfg)).toBe('low');
    expect(toGrade(9, cfg)).toBe('irrelevant');
  });
});

describe('formatHitReasons 可读摘要', () => {
  it('带标签与正负号', () => {
    const out = formatHitReasons(
      [
        { signal: 'PriceAsk', keyword: '多少钱', weight: 25 },
        { signal: 'Noise', keyword: '加微信', weight: -40 },
      ],
      SIGNAL_LABELS,
    );
    expect(out).toEqual(['询价:多少钱(+25)', '噪声:加微信(-40)']);
  });

  it('未知信号回退为原始 signal 名', () => {
    expect(formatHitReasons([{ signal: 'X', keyword: 'k', weight: 1 }])).toEqual(['X:k(+1)']);
  });
});
