/**
 * B2B V3 网站池服务（WP-02 T-02-046/047）。
 *
 * 哲学对齐（用户目标）：引擎代替人浏览"热门网站池"——每站登记
 * 登录策略与免登录公共页，登录墙命中时按序换页/换站，绝不终止会话。
 *
 * ensureDefaults 幂等语义：
 *   - 按 homepage 判重（不按 id，用户自建同名不同址不冲突）；
 *   - 用户删除过的默认站点记入 b2b_meta('sites_default_deleted_ids')，
 *     之后不再复活（T-02-040）。
 */
import {
  b2bSiteList,
  b2bSiteGetById,
  b2bSiteGetByHomepage,
  b2bSiteUpsert,
  b2bSiteRemove as dbSiteRemove,
  b2bSiteSetEnabled,
  b2bMetaGet,
  b2bMetaSet,
  type B2bSiteRow,
} from './sqlite';
import type { B2bSite } from '../shared/contract';

const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const DELETED_DEFAULTS_KEY = 'sites_default_deleted_ids';

/* ---------- 校验（T-02-012..015） ---------- */

function assertHttpUrl(url: string, label: string): string {
  const u = (url || '').trim();
  if (!u.startsWith('http://') && !u.startsWith('https://')) {
    throw new Error(`${label}必须以 http:// 或 https:// 开头`);
  }
  return u;
}

/** eTLD+1 近似：取主机名最后两段（1688.com 覆盖 s.1688.com ✓；不处理 co.uk 类多级后缀，可接受） */
function registrableDomain(host: string): string {
  const parts = host.replace(/^www\./, '').split('.').filter(Boolean);
  return parts.slice(-2).join('.');
}

function sameSite(homepage: string, url: string): boolean {
  try {
    return registrableDomain(new URL(homepage).hostname) === registrableDomain(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** 行 ↔ 契约映射 */
function toContract(r: B2bSiteRow): B2bSite {
  return {
    id: r.id,
    name: r.name,
    homepage: r.homepage,
    type: r.type,
    loginPolicy: r.loginPolicy,
    publicPaths: r.publicPaths,
    notes: r.notes,
    enabled: r.enabled,
    createdAt: r.createdAt,
  };
}

/** 写入校验 + 规整（T-02-012..015） */
export function validateSite(input: B2bSite): B2bSiteRow {
  const homepage = assertHttpUrl(input.homepage, '站点地址');
  const name = (input.name || '').trim();
  if (!name) throw new Error('站点名称不能为空');
  if (name.length > 60) throw new Error('站点名称不能超过 60 字');
  const policy = input.loginPolicy;
  if (policy !== 'none' && policy !== 'optional' && policy !== 'required') {
    throw new Error('登录策略必须是 none / optional / required');
  }
  const paths = Array.isArray(input.publicPaths) ? input.publicPaths.slice(0, 10) : [];
  for (const p of paths) {
    const u = assertHttpUrl(p.url, '公共页地址');
    if (!sameSite(homepage, u)) {
      throw new Error(`公共页「${u}」与站点主域不同（只允许同站公共页）`);
    }
  }
  return {
    id: input.id || uid('site'),
    name,
    homepage,
    type: input.type,
    loginPolicy: policy,
    publicPaths: paths.map((p) => ({ url: assertHttpUrl(p.url, '公共页地址'), note: p.note?.slice(0, 80) })),
    notes: (input.notes || '').slice(0, 300),
    enabled: input.enabled,
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

/* ---------- 默认网站池（T-02-016..038：11 站） ---------- */

/** 默认站点：覆盖搜索引擎/社媒/B2B 目录/政采/工商，登录策略如实标注 */
export const DEFAULT_SITES: Array<Omit<B2bSiteRow, 'id' | 'createdAt' | 'enabled'>> = [
  {
    name: '百度（搜索）', homepage: 'https://www.baidu.com/', type: 'media', loginPolicy: 'none',
    publicPaths: [{ url: 'https://www.baidu.com/s?wd=关键词', note: '搜索结果模板，引擎按 ICP 关键词填充' }],
    notes: '免登录可搜；结果多为站外跳转，适合作为搜索入口站',
  },
  {
    name: '必应（搜索）', homepage: 'https://www.bing.com/', type: 'media', loginPolicy: 'none',
    publicPaths: [{ url: 'https://www.bing.com/search?q=关键词', note: '搜索结果模板' }],
    notes: '免登录搜索；百度之外的搜索入口',
  },
  {
    name: '抖音（视频/评论区）', homepage: 'https://www.douyin.com/', type: 'media', loginPolicy: 'optional',
    publicPaths: [
      { url: 'https://www.douyin.com/search/关键词?type=video', note: '搜索结果模板（未登录可看部分）' },
      { url: 'https://www.douyin.com/hot', note: '热榜' },
    ],
    notes: '未登录部分页面会被登录墙拦截——引擎会自动换公共页或换站；登录后产量更高',
  },
  {
    name: '快手（视频/评论区）', homepage: 'https://www.kuaishou.com/', type: 'media', loginPolicy: 'optional',
    publicPaths: [{ url: 'https://www.kuaishou.com/search/关键词', note: '搜索结果模板' }],
    notes: '未登录可看少量内容；建议登录后巡航',
  },
  {
    name: '1688（B2B 供应商目录）', homepage: 'https://www.1688.com/', type: 'b2b', loginPolicy: 'none',
    publicPaths: [{ url: 'https://s.1688.com/selloffer/offer_search.htm?keywords=关键词', note: '供应商搜索模板（跨子域 s.1688.com）' }],
    notes: '免登录可搜供应商目录；公司名/地区结构化程度高',
  },
  {
    name: '中国政府采购网（招标公告）', homepage: 'https://www.ccgp.gov.cn/search/cr/', type: 'bid', loginPolicy: 'none',
    publicPaths: [],
    notes: '免登录公告列表；高频访问可能限流，引擎预算保守',
  },
  {
    name: '中国招标投标公共服务平台', homepage: 'https://bulletin.cebpubservice.com/', type: 'bid', loginPolicy: 'none',
    publicPaths: [],
    notes: '免登录公告浏览；站内搜索入口有限，以列表浏览为主',
  },
  {
    name: 'BOSS 直聘（招聘搜索）', homepage: 'https://www.zhipin.com/', type: 'recruit', loginPolicy: 'required',
    publicPaths: [],
    notes: '需登录后才有职位列表价值；未登录会被引擎自动跳过（不报错）',
  },
  {
    name: '企查查（工商查询）', homepage: 'https://www.qcc.com/', type: 'gongshang', loginPolicy: 'required',
    publicPaths: [{ url: 'https://www.qcc.com/web/search?key=关键词', note: '搜索模板（未登录仅少量结果）' }],
    notes: '登录后工商信息完整；未登录仅公开页有限可看',
  },
  {
    name: '天眼查（工商查询）', homepage: 'https://www.tianyancha.com/', type: 'gongshang', loginPolicy: 'optional',
    publicPaths: [{ url: 'https://www.tianyancha.com/search?key=关键词', note: '搜索模板' }],
    notes: '部分企业公开页免登可看；VIP 信息有墙',
  },
  {
    name: '爱企查（工商查询）', homepage: 'https://aiqicha.baidu.com/', type: 'gongshang', loginPolicy: 'optional',
    publicPaths: [{ url: 'https://aiqicha.baidu.com/s?q=关键词', note: '搜索模板（免费额度较大）' }],
    notes: '百度系，免费查询额度大；工商基础信息可用',
  },
];

function getDeletedDefaultIds(): Set<string> {
  try {
    const raw = b2bMetaGet(DELETED_DEFAULTS_KEY);
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function rememberDeletedDefault(id: string): void {
  const set = getDeletedDefaultIds();
  set.add(id);
  b2bMetaSet(DELETED_DEFAULTS_KEY, JSON.stringify([...set]));
}

/* ---------- API（T-02-047） ---------- */

export function siteListAll(): B2bSite[] {
  return b2bSiteList().map(toContract);
}

export function siteSave(input: B2bSite): B2bSite {
  const row = validateSite(input);
  return toContract(b2bSiteUpsert(row));
}

export function siteRemoveById(id: string): void {
  if (!id) throw new Error('缺少站点 id');
  const existing = b2bSiteGetById(id);
  if (existing && DEFAULT_SITES.some((d) => d.homepage === existing.homepage)) {
    // 删除的是默认站点：记入删除表，ensureDefaults 不再复活（T-02-040）
    rememberDeletedDefault(id);
  }
  dbSiteRemove(id);
}

export function siteToggle(id: string, enabled: boolean): B2bSite {
  const updated = b2bSiteSetEnabled(id, enabled);
  if (!updated) throw new Error('站点不存在或已删除');
  return toContract(updated);
}

export function siteEnsureDefaults(): B2bSite[] {
  const existingHomepages = new Set(b2bSiteList().map((s) => s.homepage));
  const deletedIds = getDeletedDefaultIds();
  const existingIds = new Set(b2bSiteList().map((s) => s.id));
  for (const d of DEFAULT_SITES) {
    if (existingHomepages.has(d.homepage)) continue;
    const candidateId = `site_${d.homepage.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;
    if (existingIds.has(candidateId) || deletedIds.has(candidateId)) continue;
    b2bSiteUpsert({
      ...d,
      id: candidateId,
      enabled: true,
      createdAt: new Date().toISOString(),
    });
  }
  return siteListAll();
}
