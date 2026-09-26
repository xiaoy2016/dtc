/**
 * WP-01 T-01-039（自动化替代部分）：b2b-v3 桩服务行为基线。
 * 查询类返回空集合 / 写入类参数校验后抛「未实装」——绝不返回假数据。
 * 渲染层 bridge→preload→main 链路的真机冒烟移交 9.3（需 GUI）。
 */
import { describe, it, expect } from 'vitest';
import './helpers/mock-electron';
import {
  sitesList,
  sitesUpsert,
  sitesRemove,
  sitesToggle,
  sitesEnsureDefaults,
  blogList,
  blogDetail,
  blogExport,
  blogPurge,
  blogStats,
  sessionStart,
  sessionStatus,
  sessionLoginStates,
} from '../../electron/services/b2b-v3';

describe('b2b-v3 桩服务（WP-01 骨架）', () => {
  it('查询类：返回空集合，UI 可安全渲染', () => {
    expect(sitesList()).toEqual([]);
    expect(sitesEnsureDefaults()).toEqual([]);
    expect(blogList()).toEqual({ items: [], total: 0 });
    expect(blogStats()).toEqual({ actionCounts: {}, total: 0 });
    expect(sessionStatus()).toBeNull();
    expect(sessionLoginStates()).toEqual([]);
  });

  it('写入类：参数校验先行，校验不过抛参数错误', () => {
    expect(() => sitesUpsert({ homepage: 'ftp://x' } as never)).toThrow('http');
    expect(() => sitesUpsert({ homepage: 'https://x.com', name: '' } as never)).toThrow('名称');
    expect(() => sitesRemove('')).toThrow('id');
    expect(() => sitesToggle('id1', 'yes' as never)).toThrow('布尔');
    expect(() => blogDetail('')).toThrow('id');
    expect(() => blogExport({ format: 'xml' } as never)).toThrow('json 或 csv');
    expect(() => blogPurge(0)).toThrow('≥1');
  });

  it('写入类：校验通过后抛「未实装」而非假成功', () => {
    expect(() => sitesUpsert({ homepage: 'https://x.com', name: 'x' } as never)).toThrow('尚未实装');
    expect(() => sitesRemove('id1')).toThrow('尚未实装');
    expect(() => sitesToggle('id1', true)).toThrow('尚未实装');
    expect(() => blogExport({ format: 'json' })).toThrow('尚未实装');
    expect(() => sessionStart({})).toThrow('尚未实装');
  });

  it('净化类：purge 合法参数返回 0（幂等空实现）', () => {
    expect(blogPurge(30)).toEqual({ removed: 0 });
    expect(blogDetail('abc')).toBeNull();
  });
});
