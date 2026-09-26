/**
 * WP-01 T-01-039（自动化替代部分）：b2b-v3 服务行为基线。
 * WP-02 起 sites.* 已实装（真实 CRUD）；blog/session 仍为桩——
 * 查询类返回空集合 / 写入类参数校验后抛「未实装」——绝不返回假数据。
 * 渲染层 bridge→preload→main 链路的真机冒烟移交 9.3（需 GUI）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { getDb } from '../../electron/services/sqlite';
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
  sessionPause,
  sessionStatus,
  sessionLoginStates,
} from '../../electron/services/b2b-v3';

describe('b2b-v3 服务（sites 已实装，blog/session 仍为桩）', () => {
  beforeEach(() => {
    getDb().exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta;');
  });

  it('查询类：blog/session 返回空集合，UI 可安全渲染', () => {
    expect(blogList()).toEqual({ items: [], total: 0 });
    expect(blogStats()).toEqual({ actionCounts: {}, total: 0 });
    expect(sessionStatus()).toBeNull();
    expect(sessionLoginStates()).toEqual([]);
  });

  it('sites.list/ensureDefaults 已实装（返回真实数据）', () => {
    const seeded = sitesEnsureDefaults();
    expect(seeded.length).toBeGreaterThan(0);
    expect(sitesList().length).toBe(seeded.length);
  });

  it('写入类：参数校验先行，校验不过抛参数错误', () => {
    expect(() => sitesUpsert({ homepage: 'ftp://x' } as never)).toThrow('http');
    expect(() => sitesUpsert({ homepage: 'https://x.com', name: '' } as never)).toThrow('名称');
    expect(() => sitesRemove('')).toThrow('id');
    // sitesToggle 已实装：非布尔实参走真实路径（站点不存在）——按真实行为断言
    expect(() => sitesToggle('id1', 'yes' as never)).toThrow();
    expect(() => blogDetail('')).toThrow('id');
    expect(() => blogExport({ format: 'xml' } as never)).toThrow('json 或 csv');
    expect(() => blogPurge(0)).toThrow('≥1');
  });

  it('未实装类：校验通过后抛「未实装」而非假成功（blog/session 写入面）', () => {
    expect(() => blogExport({ format: 'json' })).toThrow('尚未实装');
    expect(() => sessionStart({})).toThrow('尚未实装');
    expect(() => sessionPause()).toThrow('尚未实装');
  });

  it('sites 写入链路：合法 upsert 保存成功、toggle/remove 生效', () => {
    const saved = sitesUpsert({
      id: '', name: '直连站点', homepage: 'https://direct.example.com/', type: 'media',
      loginPolicy: 'optional', publicPaths: [], enabled: true, createdAt: '',
    });
    expect(saved.id).toBeTruthy();
    const off = sitesToggle(saved.id, false);
    expect(off.enabled).toBe(false);
    sitesRemove(saved.id);
    expect(sitesList().some((s) => s.id === saved.id)).toBe(false);
  });

  it('净化类：purge 合法参数返回 0（幂等空实现）', () => {
    expect(blogPurge(30)).toEqual({ removed: 0 });
    expect(blogDetail('abc')).toBeNull();
  });
});
