/**
 * T-16-011：DetailExtractor 黄金用例（真实页面文本样本）。
 */
import { describe, it, expect } from 'vitest';
import { extractLeads } from '../../electron/services/b2b/lead-extractor';

describe('lead-extractor（线索结构化抽取）', () => {
  it('抽取公司名 + 电话 + 地区 + 信号', () => {
    const out = extractLeads({
      url: 'https://x.test/detail/1',
      title: '东莞市华信五金制品有限公司',
      blocks: [
        '东莞市华信五金制品有限公司专业承接精密加工订单，欢迎采购方来电咨询。',
        '联系人：李经理 电话 13800138000，另诚招经销商。',
      ],
    });
    const hit = out.find((c) => c.company.includes('华信五金'));
    expect(hit).toBeTruthy();
    expect(hit!.contacts.some((c) => c.includes('13800138000'))).toBe(true);
    expect(hit!.region).toContain('东莞');
    expect(hit!.signals).toContain('采购');
    expect(hit!.signals.some((s) => s.includes('经销'))).toBe(true);
    expect(hit!.evidence).toContain('华信五金');
  });

  it('微信号确定性提取', () => {
    const out = extractLeads({
      url: 'https://x.test/detail/2',
      title: '精密零部件供应',
      blocks: ['专业生产精密轴类零件，微信：wx_lead8899，欢迎来图加工。'],
    });
    expect(out.length).toBeGreaterThan(0);
    const all = out.flatMap((c) => c.contacts);
    expect(all.some((c) => c.includes('wx_lead8899'))).toBe(true);
  });

  it('无公司名但有强信号/联系方式 → 页面级候选（company 空）', () => {
    const out = extractLeads({
      url: 'https://x.test/post/3',
      title: '求购信息',
      blocks: ['长期求购不锈钢精密铸件，月需求 5 万件，请联系 13912345678。'],
    });
    expect(out.length).toBe(1);
    expect(out[0].company).toBe('');
    expect(out[0].signals).toContain('求购');
    expect(out[0].contacts.length).toBeGreaterThan(0);
    expect(out[0].evidence).toContain('求购');
  });

  it('纯噪音页面（无公司/联系方式/信号）→ 空候选', () => {
    const out = extractLeads({
      url: 'https://x.test/feed/4',
      title: '推荐',
      blocks: ['今日热门视频：小猫跳舞合集，点击观看更多精彩内容。'],
    });
    expect(out.length).toBe(0);
  });

  it('同一公司多次出现 hits 递增（可信度）', () => {
    const out = extractLeads({
      url: 'https://x.test/detail/5',
      title: '供应商名录',
      blocks: [
        '苏州市恒达精密部件有限公司通过 ISO9001 认证。',
        '据行业报告，苏州市恒达精密部件有限公司年产值过亿。',
      ],
    });
    const hit = out.find((c) => c.company.includes('恒达精密'));
    expect(hit?.hits).toBe(2);
  });

  it('邮箱提取', () => {
    const out = extractLeads({
      url: 'https://x.test/detail/6',
      title: '合作',
      blocks: ['商务合作请发邮件至 sales@huaxin-hardware.com。'],
    });
    const all = out.flatMap((c) => c.contacts);
    expect(all.some((c) => c.includes('sales@huaxin-hardware.com'))).toBe(true);
  });
});
