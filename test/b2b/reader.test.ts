/**
 * WP-05：reader 模块单测（T-05-030..046 选摘）。
 * 覆盖：分句边界（N11 修复）、hash 去重（N12 修复）、实体/区域/金额/日期、
 *       噪音表、digest 组装/截断/相关性、池 LRU。
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeText,
  splitSentences,
  mergeParagraphs,
  dedupeByHash,
  fnv1a,
} from '../../electron/services/b2b/reader/segmenter';
import {
  extractCompanies,
  extractRegions,
  extractDates,
  extractAmounts,
} from '../../electron/services/b2b/reader/entity';
import { isPureNoise } from '../../electron/services/b2b/reader/noise';
import { buildPageDigest, relevancePreScore } from '../../electron/services/b2b/reader/digest-builder';
import { addDigestToPool, poolToDigestText, POOL_MAX, type DigestPool } from '../../electron/services/b2b/reader/pool';

describe('segmenter（T-05-012..015/062）', () => {
  it('归一化：全角→半角、空白折叠', () => {
    expect(normalizeText('ＡＢＣ　１２３，测试。')).toBe('ABC 123,测试.');
  });

  it('T-05-013：6 字下限（N11 修复验证——7 字公司名入池）', () => {
    const out = splitSentences('XX机械制造厂。正常长度的句子会被保留。短句');
    expect(out).toContain('XX机械制造厂');
    expect(out).not.toContain('短句'); // 2 字 < 6
  });

  it('超长切分 ≤200', () => {
    const long = '甲'.repeat(450);
    const out = splitSentences(long);
    expect(out.every((s) => s.length <= 200)).toBe(true);
    expect(out.join('').length).toBe(450);
  });

  it('段落聚合 ≤300', () => {
    const merged = mergeParagraphs(['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(100)]);
    expect(merged.length).toBe(2);
    expect(merged[0].length).toBe(201);
  });

  it('hash 去重：同前 60 字不同尾的行都保留（N12 修复验证）', () => {
    const head = '东莞市华信五金制品有限公司经营范围变更公告详情说明内容第一部分'.repeat(2).slice(0, 60);
    const out = dedupeByHash([`${head}甲段补充`, `${head}乙段补充`, `${head}甲段补充`]);
    expect(out).toHaveLength(2);
  });

  it('fnv1a 稳定且区分', () => {
    expect(fnv1a('abc')).toBe(fnv1a('abc'));
    expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
  });
});

describe('entity（T-05-008..011）', () => {
  it('公司名提取', () => {
    const t = '东莞市华信五金制品有限公司承接订单，苏州市恒达精密部件有限公司也参与，老王说厂里效益不错。';
    const c = extractCompanies(t);
    expect(c.some((x) => x.includes('华信五金制品有限公司'))).toBe(true);
    expect(c.some((x) => x.includes('恒达精密部件有限公司'))).toBe(true);
  });

  it('区域/日期/金额', () => {
    const t = '广东东莞某厂 2026年8月1日 中标，金额 350万元，3天后开标。';
    expect(extractRegions(t)).toContain('广东');
    expect(extractRegions(t)).toContain('东莞');
    expect(extractDates(t).some((d) => d.includes('2026'))).toBe(true);
    expect(extractAmounts(t).some((a) => a.includes('350'))).toBe(true);
  });
});

describe('noise（T-05-016/017）', () => {
  it('通用噪音全串命中', () => {
    for (const n of ['首页', '上一页', '扫码登录', '版权所有', '友情链接', '暂无数据', '查看详情', '点赞']) {
      expect(isPureNoise(n)).toBe(true);
    }
  });

  it('正常内容不判噪', () => {
    expect(isPureNoise('东莞市华信五金制品有限公司承接精密加工订单')).toBe(false);
    expect(isPureNoise('某市智能制造装备采购公告')).toBe(false);
  });

  it('分站噪音：抖音导航词', () => {
    expect(isPureNoise('热榜', 'douyin.com')).toBe(true);
    expect(isPureNoise('走进这家做了20年精密加工的机械厂', 'douyin.com')).toBe(false);
  });
});

describe('digest-builder（T-05-018..022）', () => {
  const keywords = ['精密加工', '机械制造'];

  it('字段完整 + 关键词命中标注（不过滤）', () => {
    const d = buildPageDigest({
      url: 'https://a.com/list',
      title: '精密加工供应商列表',
      headings: ['行业分类'],
      blocks: [
        '东莞市华信五金制品有限公司承接精密加工订单，交期3天。',
        '苏州市恒达精密部件有限公司 2026年8月1日 新厂投产。',
        '首页 上一页 下一页',
      ],
      keywords,
    });
    expect(d.digestId).toBeTruthy();
    expect(d.keywordsHit).toContain('精密加工');
    expect(d.blocks.length).toBeGreaterThan(0);
    expect(d.blocks.some((b) => b.includes('华信五金'))).toBe(true);
    expect(d.entities.companies.length).toBeGreaterThan(0);
    expect(d.relevancePre).toBeGreaterThan(0);
    expect(d.relevancePre).toBeLessThanOrEqual(100);
  });

  it('截断 ≤4000 字符', () => {
    const blocks = Array.from({ length: 300 }, (_, i) => `公司${i}设备有限公司生产经营各类机械产品与服务事项记录条目${i}`);
    const d = buildPageDigest({ url: 'https://a.com/big', title: 't', blocks, keywords: [] });
    expect(d.blocks.join('').length).toBeLessThanOrEqual(4000);
  });

  it('relevancePreScore 分级：relevant/partial/noise 边界', () => {
    const hit2kw = relevancePreScore('精密加工与机械制造订单', keywords);
    expect(hit2kw.score).toBeGreaterThanOrEqual(50); // 双关键词命中
    const none = relevancePreScore('今天天气不错适合出行', keywords);
    expect(none.score).toBe(0);
    expect(relevancePreScore('XX有限公司招聘', []).score).toBeGreaterThan(0); // 公司实体也有分
  });
});

describe('性能 bench（T-05-045/046）', () => {
  it('5000 字 digest ≤15ms', () => {
    const blocks = Array.from(
      { length: 60 },
      (_, i) => `公司${i}有限公司从事精密加工与机械制造相关业务，服务范围涵盖珠三角与长三角地区，长期采购原材料与设备，交期要求严格。`
    );
    const start = performance.now();
    buildPageDigest({ url: 'https://b.com/5k', title: 't', blocks, keywords: ['精密加工'] });
    expect(performance.now() - start).toBeLessThan(15);
  });

  it('20000 字 digest ≤50ms', () => {
    const blocks = Array.from(
      { length: 250 },
      (_, i) => `公司${i}有限公司从事精密加工与机械制造相关业务，服务范围涵盖珠三角与长三角地区，长期采购原材料与设备，交期要求严格，欢迎来电咨询洽谈合作事宜。`
    );
    const start = performance.now();
    buildPageDigest({ url: 'https://b.com/20k', title: 't', blocks, keywords: ['精密加工'] });
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe('pool（T-05-057..059）', () => {
  it('LRU 上限 200，淘汰最旧', () => {
    const pool: DigestPool = new Map();
    for (let i = 0; i < 250; i++) {
      addDigestToPool(pool, {
        digestId: `d${i}`, url: `https://a.com/${i}`, title: 't', headings: [],
        blocks: [`第${i}条独特内容块用于填充池测试数据`], entities: { companies: [], regions: [], dates: [], amounts: [] },
        keywordsHit: [], relevancePre: 0, createdAt: new Date().toISOString(),
      });
    }
    expect(pool.size).toBeLessThanOrEqual(POOL_MAX);
    // 最旧的被淘汰（第 0 条不在）
    const texts = [...pool.values()].map((v) => v.text);
    expect(texts.some((t) => t.includes('第0条'))).toBe(false);
    expect(texts.some((t) => t.includes('第249条'))).toBe(true);
  });

  it('hash 级去重：同块重复入池只记一次（T-05-027 二次快照合并）', () => {
    const pool: DigestPool = new Map();
    const block = '东莞市华信五金制品有限公司承接精密加工订单，交期3天。';
    const mk = (url: string) => ({
      digestId: 'd', url, title: 't', headings: [],
      blocks: [block], entities: { companies: [], regions: [], dates: [], amounts: [] },
      keywordsHit: [], relevancePre: 0, createdAt: new Date().toISOString(),
    });
    expect(addDigestToPool(pool, mk('https://a.com/1'))).toBe(1);
    expect(addDigestToPool(pool, mk('https://a.com/1'))).toBe(0); // 同页二次快照
    expect(addDigestToPool(pool, mk('https://a.com/2'))).toBe(0); // 跨页同文
    expect(pool.size).toBe(1);
  });

  it('poolToDigestText 格式与上限', () => {
    const pool: DigestPool = new Map();
    for (let i = 0; i < 5; i++) {
      addDigestToPool(pool, {
        digestId: 'd', url: `https://a.com/${i}`, title: 't', headings: [],
        blocks: [`第${i}条内容块数据信息`], entities: { companies: [], regions: [], dates: [], amounts: [] },
        keywordsHit: [], relevancePre: 0, createdAt: new Date().toISOString(),
      });
    }
    const text = poolToDigestText(pool, 3);
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toContain('https://a.com/');
  });
});
