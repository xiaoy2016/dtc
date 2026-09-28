/**
 * T-16-003..005：详情页结构化抽取（线索候选素材）。
 * 规则优先：联系方式（电话/微信/邮箱）确定性正则——不浪费 token；
 * 公司名候选用"后缀词表+上下文窗口"；信号词识别；地区词表。
 * 输出 LeadCandidate[]，每条必带 evidence（原文证据），无证据不入库。
 */
import type { LeadCandidate } from '../../../shared/contract';

const PHONE_RE = /1[3-9]\d{9}|0\d{2,3}-?\d{7,8}/g;
const WECHAT_RE = /(?:微信|加微|加V|VX|vx|V信)[:：\s]*([A-Za-z][A-Za-z0-9_-]{5,19}|\d{6,15})/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SIGNAL_RE = /(采购|求购|招标|中标|招聘|急聘|新厂|投产|扩建|招商|诚招经销|代理商)/g;

/** 公司名后缀词表（弱门槛：命中即候选，准确性由评分与 AI 把关） */
const COMPANY_SUFFIX_RE = /([\u4e00-\u9fa5A-Za-z0-9（）()]{2,14}(?:有限公司|有限责任公司|股份有限公司|集团|厂|公司|商行|经营部|工作室|中心|店))/g;

const REGION_WORDS = [
  '北京', '上海', '广州', '深圳', '东莞', '佛山', '苏州', '杭州', '宁波', '青岛',
  '武汉', '成都', '重庆', '西安', '郑州', '南京', '无锡', '温州', '泉州', '厦门',
  '中山', '惠州', '天津', '合肥', '长沙', '山东', '浙江', '江苏', '广东', '福建',
  '河南', '河北', '四川', '湖北', '湖南', '安徽', '辽宁',
];

export interface ExtractInput {
  url: string;
  title: string;
  blocks: string[];
  comments?: string[];
}

export function extractLeads(input: ExtractInput): LeadCandidate[] {
  const text = [input.title, ...input.blocks, ...(input.comments ?? [])].join('\n');
  if (!text.trim()) return [];

  // 联系方式：确定性提取（全页聚合）
  const contacts = new Set<string>();
  for (const re of [PHONE_RE, WECHAT_RE, EMAIL_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) contacts.add(m[0].trim());
  }

  const signals = [...new Set(text.match(SIGNAL_RE) ?? [])];
  const regions = REGION_WORDS.filter((r) => text.includes(r));

  const candidates = new Map<string, LeadCandidate>();
  COMPANY_SUFFIX_RE.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = COMPANY_SUFFIX_RE.exec(text))) {
    const name = cm[1].trim();
    if (name.length < 4) continue;
    const existing = candidates.get(name);
    if (existing) {
      existing.hits += 1;
      continue;
    }
    candidates.set(name, {
      company: name,
      contacts: [...contacts],
      region: regions[0] ?? '',
      signals: [...signals],
      evidence: text.slice(Math.max(0, cm.index - 40), cm.index + name.length + 60).replace(/\s+/g, ' ').trim(),
      url: input.url,
      hits: 1,
    });
  }

  // 无公司名但有联系方式/强信号：以页面为单位产出候选（company 留空待 AI 补全）
  if (candidates.size === 0 && (contacts.size > 0 || signals.length > 0)) {
    candidates.set(`__page__${input.url}`, {
      company: '',
      contacts: [...contacts],
      region: regions[0] ?? '',
      signals,
      evidence: text.slice(0, 160).replace(/\s+/g, ' ').trim(),
      url: input.url,
      hits: 1,
    });
  }

  return [...candidates.values()];
}
