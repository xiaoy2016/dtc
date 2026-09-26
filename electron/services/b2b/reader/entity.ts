/**
 * 实体提取（T-05-008..011）：公司名 / 日期 / 金额 / 区域。
 * 供相关性预打分与 AI 摘要的 found 段做原料——只标注，不过滤（R5）。
 */
import { normalizeText } from './segmenter';

/** 区域词表（T-05-011）：34 省级 + 直辖市 + 主要城市（摘要用途，非行政区划全集） */
export const REGIONS: string[] = [
  '北京', '天津', '上海', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江', '江苏', '浙江', '安徽',
  '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '海南', '四川', '贵州', '云南', '陕西',
  '甘肃', '青海', '台湾', '内蒙古', '广西', '西藏', '宁夏', '新疆', '香港', '澳门',
  '深圳', '广州', '东莞', '佛山', '苏州', '杭州', '宁波', '南京', '无锡', '成都', '武汉',
  '西安', '郑州', '青岛', '济南', '长沙', '厦门', '福州', '合肥', '沈阳', '大连', '昆明', '贵阳',
];

/** 公司名候选（T-05-010）：2-16 字前缀 + 主体后缀；排除噪音开头 */
const COMPANY_SUFFIX =
  '(有限公司|有限责任公司|股份有限公司|股份公司|集团公司|集团|制造厂|机械厂|工具厂|五金厂|研究所|研究院|设计院|事务所|工作室|商行|门市部|经营部|服务中心|合作社|医院|学校)';

const COMPANY_RE = new RegExp(
  `([\u4e00-\u9fa5A-Za-z0-9]{2,16}?(?:省|市|区|县)?[\u4e00-\u9fa5A-Za-z0-9]{0,12}${COMPANY_SUFFIX})`,
  'g'
);

/** 噪音开头（个人昵称/泛称不当年公司名） */
const NOT_COMPANY = /^(我们|你们|他们|这家|那个|一个|某家|很多|所有|国内|国外|全国|本地|网上|线上|今天|昨天|以前|之前)/;

export function extractCompanies(text: string): string[] {
  const t = normalizeText(text);
  const out = new Set<string>();
  for (const m of t.matchAll(COMPANY_RE)) {
    const name = m[1];
    if (!name || NOT_COMPANY.test(name)) continue;
    if (name.length < 5 && !/(公司|集团|研究院|事务所)/.test(name)) continue; // 过短且非强后缀
    out.add(name);
    if (out.size >= 20) break;
  }
  return [...out];
}

/** 日期（T-05-008）：绝对日期 + 相对时间 */
const DATE_PATTERNS: RegExp[] = [
  /\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?/g,
  /\d{1,2}月\d{1,2}日/g,
  /(\d+|半)(个)?(小时|天|日|周|月|年)(前|后)/g,
  /(今天|昨天|前天|上周|本月|上月|近日|近期)/g,
];

export function extractDates(text: string): string[] {
  const t = normalizeText(text);
  const out = new Set<string>();
  for (const re of DATE_PATTERNS) {
    for (const m of t.matchAll(re)) {
      out.add(m[0]);
      if (out.size >= 10) break;
    }
  }
  return [...out];
}

/** 金额（T-05-009） */
const AMOUNT_RE = /(¥|￥|RMB|人民币)?\s?\d[\d,，]*(?:\.\d+)?\s?(万元|亿元|万|亿|元)/g;

export function extractAmounts(text: string): string[] {
  const t = normalizeText(text);
  const out = new Set<string>();
  for (const m of t.matchAll(AMOUNT_RE)) {
    out.add(m[0].trim());
    if (out.size >= 10) break;
  }
  return [...out];
}

export function extractRegions(text: string): string[] {
  const t = normalizeText(text);
  const out = new Set<string>();
  for (const r of REGIONS) {
    if (t.includes(r)) out.add(r);
    if (out.size >= 10) break;
  }
  return [...out];
}

export function extractAll(text: string): {
  companies: string[];
  regions: string[];
  dates: string[];
  amounts: string[];
} {
  return {
    companies: extractCompanies(text),
    regions: extractRegions(text),
    dates: extractDates(text),
    amounts: extractAmounts(text),
  };
}
