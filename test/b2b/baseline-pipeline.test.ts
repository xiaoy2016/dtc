/**
 * T-00-032/033 基线单测：buildCompanyRows / cleanName / displayName
 * 目的：固化 2026-09-26 当前行为，作为 V3 弱关联改造（WP-07/WP-11）的对照基线。
 * 基线中记录的缺陷（如 cleanName 中段剥词）在 V3 改造后由对应任务更新本文件。
 */
import { describe, it, expect } from 'vitest';
import './helpers/mock-electron';
import { cleanName, displayName, buildCompanyRows } from '../../electron/services/b2b';

const icp = {
  id: 'icp_test',
  industry: '机械制造',
  productLine: '精密加工设备',
  keywords: ['机械', '精密加工'],
  regions: ['广东', '江苏'],
  sizeHint: '50-500人',
  rawInput: '',
  createdAt: '2026-09-26T00:00:00.000Z',
};

describe('cleanName（去重名归一）当前行为基线', () => {
  it('普通公司名：剥后缀与空白', () => {
    expect(cleanName('东莞市华信五金制品有限公司')).toBe('东莞市华信五金制品');
    expect(cleanName('华信 机械  有限公司')).toBe('华信机械');
  });

  it('基线缺陷记录：名称中段的「采购」等词被全局剥离（V3 计划改为仅剥前缀，T-07-10）', () => {
    expect(cleanName('XX采购有限公司')).toBe('XX');
  });

  it('括注被整体移除，制造厂后缀不在剥离表', () => {
    expect(cleanName('佛山市凯锐工具制造厂（普通合伙）')).toBe('佛山市凯锐工具制造厂');
  });
});

describe('displayName（显示名轻度清洗）当前行为基线', () => {
  it('公告词被移除', () => {
    expect(displayName('某市第一中学实验室设备采购公告')).toBe('某市第一中学实验室设备');
  });

  it('部分匹配的公示词产生残留括注（V3 改造关注点）', () => {
    expect(displayName('XX（中标候选人公示）有限公司')).toBe('XX（中标）有限公司');
  });

  it('空括注被移除（无空格残留）', () => {
    expect(displayName('XX（）有限公司')).toBe('XX有限公司');
  });
});

describe('buildCompanyRows 当前行为基线', () => {
  it('bid 来源：信号含 bid，评分含发标权重与 URL 加分', () => {
    const { rows, filtered } = buildCompanyRows(
      [{ title: '某市智能制造装备采购公告', url: 'http://x/zhaobiao', company: '', region: '' }],
      { type: 'bid', url: 'https://www.ccgp.gov.cn/' },
      icp
    );
    expect(filtered).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0].signals).toContain('bid');
    // 1 基线 + 3 发标 + 1 URL = 5（无关键词/区域命中）
    expect(rows[0].score).toBe(5);
    expect(rows[0].dedupeKey).toBe('某市智能制造装备::bid');
  });

  it('关键词命中加成：media 来源软筛开启时命中关键词的条目正常入库', () => {
    const { rows } = buildCompanyRows(
      [{ title: '华信机械制造有限公司诚聘机械工程师', url: '', company: '', region: '' }],
      { type: 'media', url: 'https://www.douyin.com/' },
      icp,
      { mediaSoftFilter: true }
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].signals).toContain('recruit'); // 「诚聘」命中招聘词
    // 1 基线 + 2 关键词 + 1 recruit = 4
    expect(rows[0].score).toBe(4);
  });

  it('media 软筛基线：全串昵称被拦，带后缀噪声不被拦（T-06-06 改造点）', () => {
    const { rows, filtered } = buildCompanyRows(
      [
        { title: '楼主', url: '', company: '', region: '' },
        { title: '展开更多评论哦朋友们', url: '', company: '', region: '' },
      ],
      { type: 'media', url: 'https://www.douyin.com/' },
      icp,
      { mediaSoftFilter: true }
    );
    expect(filtered).toBe(1); // 「楼主」被拦
    expect(rows).toHaveLength(1); // 「展开更多评论哦朋友们」漏过（^$ 全串匹配缺陷）
  });

  it('区域命中：e.region 优先，缺失时从标题匹配 ICP 区域', () => {
    const { rows } = buildCompanyRows(
      [{ title: '广东华信机械有限公司新厂投产', url: '', company: '', region: '' }],
      { type: 'media', url: 'https://www.douyin.com/' },
      icp,
      { mediaSoftFilter: true }
    );
    expect(rows[0].region).toBe('广东');
  });

  it('归一后过短条目被过滤', () => {
    const { rows, filtered } = buildCompanyRows(
      [{ title: '赞', url: '', company: '', region: '' }],
      { type: 'media', url: 'https://www.douyin.com/' },
      icp,
      { mediaSoftFilter: true }
    );
    expect(filtered).toBe(1);
    expect(rows).toHaveLength(0);
  });
});
