/**
 * B端企业获客流水线 · ② 数据源配置（网页浏览方案，支持配置）
 */

import { b2bSourceList, b2bSourceUpsert, b2bSourceRemove, type B2bSourceRow } from '../sqlite';
import type { B2bSource, B2bSourceType } from '../../shared/contract';
import { uid } from './shared';

/** 预置默认数据源（选择器留空走类型兜底，用户可按站点实际情况在 UI 配置校准） */
const DEFAULT_SOURCES: Array<{ name: string; type: B2bSourceType; url: string }> = [
  { name: '抖音（视频/评论区）', type: 'media', url: 'https://www.douyin.com/' },
  { name: '快手（视频/评论区）', type: 'media', url: 'https://www.kuaishou.com/' },
  { name: '百度（搜索）', type: 'media', url: 'https://www.baidu.com/' },
  { name: '中国政府采购网（招标公告）', type: 'bid', url: 'https://www.ccgp.gov.cn/search/cr/' },
  { name: '中国招标投标公共服务平台', type: 'bid', url: 'https://bulletin.cebpubservice.com/' },
  { name: 'BOSS 直聘（招聘搜索）', type: 'recruit', url: 'https://www.zhipin.com/' },
  { name: '企查查（工商查询）', type: 'gongshang', url: 'https://www.qcc.com/' },
  { name: '1688（B2B 供应商目录）', type: 'b2b', url: 'https://www.1688.com/' },
];

function toContractSource(r: B2bSourceRow): B2bSource {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    url: r.url,
    listSelector: r.listSelector,
    titleSelector: r.titleSelector,
    companySelector: r.companySelector,
    regionSelector: r.regionSelector,
    enabled: r.enabled,
    createdAt: r.createdAt,
  };
}

export function b2bSourceEnsureDefaults(): B2bSource[] {
  // 逐条按 URL 补预置：老用户也能拿到新增的常用平台（抖音/快手/百度等），已删过的源不会被强插
  const existing = new Set(b2bSourceList().map((s) => s.url));
  for (const s of DEFAULT_SOURCES) {
    if (existing.has(s.url)) continue;
    b2bSourceUpsert({
      ...s,
      listSelector: '',
      titleSelector: '',
      companySelector: '',
      regionSelector: '',
      id: uid('src'),
      enabled: true,
      createdAt: new Date().toISOString(),
    });
  }
  return b2bSourceList().map(toContractSource);
}

export function b2bSourceSave(source: B2bSource): B2bSource {
  const url = (source.url || '').trim();
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    throw new Error('数据源地址必须以 http:// 或 https:// 开头');
  }
  const row: B2bSourceRow = {
    id: source.id || uid('src'),
    name: source.name.trim().slice(0, 60) || '未命名数据源',
    type: source.type,
    url,
    listSelector: (source.listSelector || '').trim().slice(0, 200),
    titleSelector: (source.titleSelector || '').trim().slice(0, 200),
    companySelector: (source.companySelector || '').trim().slice(0, 200),
    regionSelector: (source.regionSelector || '').trim().slice(0, 200),
    enabled: source.enabled,
    createdAt: source.createdAt || new Date().toISOString(),
  };
  return toContractSource(b2bSourceUpsert(row));
}

export function b2bSourceRemoveById(id: string): void {
  b2bSourceRemove(id);
}

export function b2bSourceListAll(): B2bSource[] {
  return b2bSourceList().map(toContractSource);
}
