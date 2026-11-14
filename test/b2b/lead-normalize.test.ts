/**
 * FR-E9 标准化引擎单测（T-E9-002，设计：docs/需求/6-线索去重.html 第二章）。
 * 覆盖：全半角归一、标点剥离、企业后缀迭代剥离、空串兜底、
 * 手机号 +86/空格横线、邮箱小写、批量去重、地区后缀、URL 域名键（www/端口/路径）。
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeCompanyName,
  normalizePhone,
  normalizeEmail,
  normalizeContact,
  normalizeContactList,
  normalizeRegionName,
  extractHost,
  NAME_SUFFIX_VERSION,
} from '../../client/shared/lead-normalize';

describe('normalizeCompanyName（匹配键）', () => {
  it('全角→半角 + 去标点空白 + 小写', () => {
    expect(normalizeCompanyName('ＡＢＣ（中国）· 陶瓷')).toBe('abc中国陶瓷');
    expect(normalizeCompanyName('Tech ＆ Co.')).toBe('tech');
  });

  it('迭代剥离中文企业后缀（长后缀优先）', () => {
    expect(normalizeCompanyName('阿里巴巴集团股份有限公司')).toBe('阿里巴巴');
    expect(normalizeCompanyName('佛山某某陶瓷有限公司')).toBe('佛山某某陶瓷');
    expect(normalizeCompanyName('杭州某某科技有限责任公司')).toBe('杭州某某科技');
    expect(normalizeCompanyName('某某集团公司')).toBe('某某');
  });

  it('迭代剥离英文后缀（inc/llc/ltd/corp/co）', () => {
    expect(normalizeCompanyName('ACME Inc.')).toBe('acme');
    expect(normalizeCompanyName('Globex LLC')).toBe('globex');
    expect(normalizeCompanyName('Initech Ltd')).toBe('initech');
    expect(normalizeCompanyName('Umbrella Corp')).toBe('umbrella');
  });

  it('剥完为空串时回退原文小写兜底（不返回空串）', () => {
    expect(normalizeCompanyName('有限公司')).toBe('有限公司');
    expect(normalizeCompanyName('公司')).toBe('公司');
  });

  it('非字符串与空输入返回空串', () => {
    expect(normalizeCompanyName('')).toBe('');
    expect(normalizeCompanyName(undefined as unknown as string)).toBe('');
  });

  it('后缀表带版本号（匹配留痕用）', () => {
    expect(NAME_SUFFIX_VERSION).toMatch(/^suffix-v\d+/);
  });
});

describe('联系方式标准化', () => {
  it('手机号去空格/横线/+86 前缀', () => {
    expect(normalizePhone('138 0013 8000')).toBe('13800138000');
    expect(normalizePhone('138-0013-8000')).toBe('13800138000');
    expect(normalizePhone('+86 13800138000')).toBe('13800138000');
    expect(normalizePhone('8613800138000')).toBe('13800138000');
  });

  it('非 13 位的 86 开头数字不误剥前缀（固话区号保护）', () => {
    expect(normalizePhone('0757-86138000')).toBe('075786138000');
  });

  it('邮箱统一小写', () => {
    expect(normalizeEmail(' Sales@Example.COM ')).toBe('sales@example.com');
  });

  it('按形态分流：邮箱/电话/其他（微信名等）透传小写', () => {
    expect(normalizeContact('ＷＸ－ABC_123')).toBe('wx-abc_123');
    expect(normalizeContact('138-0013-8000')).toBe('13800138000');
    expect(normalizeContact('')).toBe('');
  });

  it('批量标准化去重丢空', () => {
    expect(normalizeContactList(['138-0013-8000', '+86 13800138000', ' A@B.COM ', ''])).toEqual([
      '13800138000',
      'a@b.com',
    ]);
  });
});

describe('地区与域名标准化', () => {
  it('地区去行政后缀', () => {
    expect(normalizeRegionName('广东省')).toBe('广东');
    expect(normalizeRegionName('佛山市')).toBe('佛山');
    expect(normalizeRegionName('内蒙古自治区')).toBe('内蒙古');
    expect(normalizeRegionName(' 香港 ')).toBe('香港');
  });

  it('URL 取域名键：去协议/路径/端口/www', () => {
    expect(extractHost('https://www.Example.com:8080/a/b?x=1')).toBe('example.com');
    expect(extractHost('example.com/page')).toBe('example.com');
    expect(extractHost('http://blog.example.org')).toBe('blog.example.org');
  });

  it('URL 无法解析返回空串', () => {
    expect(extractHost('')).toBe('');
    expect(extractHost('not a url')).toBe('');
  });
});
