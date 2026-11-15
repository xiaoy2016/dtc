/**
 * FR-E9 线索标准化引擎（设计：docs/需求/6-线索去重.html 第二章，T-E9-002）。
 * 纯函数：输出只作匹配键与索引，不回写、不覆盖原始名称（PRD §5.6）。
 * 后缀表为配置常量并带版本号；golden set 校准（T-E8-006 共用样本）后升版固化。
 */

/** 企业后缀剥离表版本（随匹配留痕） */
export const NAME_SUFFIX_VERSION = 'suffix-v0';

/**
 * 后缀剥离表：迭代剥离至无匹配（长后缀优先，避免「有限公司」先剥掉「股份有限」残头）。
 * 中英文混合；剥完主体为空串视为无法标准化，调用方回退原文小写。
 */
const COMPANY_SUFFIXES = [
  // 中文（长→短）
  '股份有限公司',
  '有限责任公司',
  '股份公司',
  '有限公司',
  '集团公司',
  '公司',
  '集团',
  // 英文（小写；norm 已转小写）
  'inc.',
  'inc',
  'llc',
  'ltd.',
  'ltd',
  'corp.',
  'corp',
  'co.',
  'co',
];

/** 全角→半角（FF01–FF5E 平移 + 全角空格），再统一小写 */
function foldWidth(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code === 0x3000) out += ' ';
    else if (code >= 0xff01 && code <= 0xff5e) out += String.fromCharCode(code - 0xfee0);
    else out += ch;
  }
  return out;
}

/**
 * 公司名称标准化（匹配键）：
 * ① 全角→半角 ② 去空白与标点/符号 ③ 转小写 ④ 迭代剥企业后缀。
 * 剥离结果为空串时回退「原文小写+去空白」兜底（不参与 L4/L5 匹配由上层判断）。
 */
export function normalizeCompanyName(raw: string): string {
  const folded = foldWidth(typeof raw === 'string' ? raw : '');
  const noPunct = folded.replace(/[\p{P}\p{S}\s]/gu, '').toLowerCase();
  if (!noPunct) return '';

  let name = noPunct;
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of COMPANY_SUFFIXES) {
      if (name.endsWith(suffix)) {
        name = name.slice(0, -suffix.length);
        changed = true;
      }
    }
  }
  // 剥完为空串 = 名称本身就是后缀，视为无法标准化，回退原文小写兜底
  return name || noPunct;
}

/** 手机/座机标准化：去空格横线点、去 +86/86 前缀，保留纯数字串 */
export function normalizePhone(raw: string): string {
  const digits = (typeof raw === 'string' ? raw : '').replace(/[\s\-–—.（）()+]/g, '');
  if (!/^\d+$/.test(digits)) return digits.trim();
  // 86 前缀 + 13 位（86 + 11 位手机号）才剥，避免误剥 86 开头的固话区号
  if (digits.length === 13 && digits.startsWith('86')) return digits.slice(2);
  return digits;
}

/** 邮箱标准化：trim + 小写（域名与本地名统一小写） */
export function normalizeEmail(raw: string): string {
  return (typeof raw === 'string' ? raw : '').trim().toLowerCase();
}

/** 联系方式标准化入口：按形态分流（@ → 邮箱；纯数字/手机号形态 → 电话；其余原文小写透传） */
export function normalizeContact(raw: string): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  if (text.includes('@')) return normalizeEmail(text);
  if (/^[\d\s\-–—.（）()+86]+$/.test(text)) return normalizePhone(text);
  return foldWidth(text).replace(/\s/g, '').toLowerCase();
}

/** 批量标准化联系方式并去重、丢空 */
export function normalizeContactList(contacts: readonly string[]): string[] {
  return [...new Set(contacts.map(normalizeContact).filter(Boolean))];
}

/** 地区标准化：去省/市/自治区/特别行政区后缀 + trim（region_norm 复合键用） */
export function normalizeRegionName(raw: string): string {
  return (typeof raw === 'string' ? raw : '')
    .trim()
    .replace(/(特别行政区|自治区|省|市)$/g, '')
    .trim();
}

/** URL → 域名键：小写、去协议/端口/路径/查询、去 www 前缀（L2 匹配键）；无法解析返回空串 */
export function extractHost(url: string): string {
  const text = (typeof url === 'string' ? url : '').trim();
  if (!text) return '';
  try {
    const u = new URL(text.includes('://') ? text : `https://${text}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host || '';
  } catch {
    return '';
  }
}

/* ------------------------ 线索质检闸门标准化（T-AC-006，纯函数） ------------------------ */

/** 零宽字符与软连字符（昵称/评论键共用清理集） */
const ZERO_WIDTH_RE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
/** 控制字符（含 \t\r\n，昵称内不应携带） */
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g;

/** 昵称标准化（T-AC-006 闸门）：控制/零宽字符清理 → 全半角统一（全角空格→空格）→ 空白折叠 → 去首尾空格 */
export function normalizeNickname(raw: string): string {
  const text = typeof raw === 'string' ? raw : '';
  const cleaned = text.replace(CONTROL_RE, '').replace(ZERO_WIDTH_RE, '');
  return foldWidth(cleaned).replace(/\s+/g, ' ').trim();
}

/**
 * 评论幂等键标准化（T-AC-006 闸门，证据幂等键「评论标识」部分）：
 * 零宽/控制字符清理 + 全半角统一 + case fold + 去除全部空白（含全角空格）——
 * 键语义不做展示，空白不参与比对：同一评论重识别（OCR 噪音在容差内）归一同键。
 */
export function normalizeCommentKey(raw: string): string {
  const text = typeof raw === 'string' ? raw : '';
  const cleaned = text.replace(CONTROL_RE, '').replace(ZERO_WIDTH_RE, '');
  return foldWidth(cleaned).toLowerCase().replace(/\s+/g, '');
}
