/**
 * WP-08：自主巡航引擎集成测试（T-08-074..080 mock 全链）。
 * wc 用闭包状态机伪造：登录探测 / 文本分块 / 链接脚本 三通道按 URL 供给。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace } from '../../electron/services/sqlite';
import { siteSave, siteListAll } from '../../electron/services/b2b-sites';
import { engine, setCruiseEventSender, dailyKey, dailyCount, bumpDaily } from '../../electron/services/b2b/cruise-engine';
import { __resetLoginStateForTests } from '../../electron/services/b2b-login';
import type { EngineWc } from '../../electron/services/b2b/cruise-engine';
import type { B2bCruiseEvent } from '../../electron/shared/contract';

const LOGIN_KEY = 'hasModal';
const TEXT_KEY = 'headings';
const LINKS_KEY = "a[href]";

interface SiteScript {
  /** 登录探测返回（缺省 = 正常页） */
  probe?: { url?: string; text?: string; hasModal?: boolean };
  /** 每次取文的 blocks 工厂（参数 = 取文次数） */
  blocks: (n: number) => string[];
  /** 每次取链的返回（参数 = 取链次数）；空 = 无链接 */
  links?: (n: number) => Array<{ label: string; href: string; context?: string }>;
}

function makeWc(scripts: Record<string, SiteScript>): EngineWc {
  let url = 'about:blank';
  let textN = 0;
  let linksN = 0;
  const current = () => {
    if (scripts[url]) return scripts[url];
    const key = Object.keys(scripts).find((k) => url.includes(k));
    return (key && scripts[key]) ?? Object.values(scripts)[0];
  };
  return {
    getURL: () => url,
    isDestroyed: () => false,
    async loadURL(target: string) { url = target; },
    async executeJavaScript(code: string) {
      if (code.trim() === 'document.readyState') return 'complete'; // 引擎 waitRendered 轮询
      const s = current();
      if (code.includes(LOGIN_KEY)) return s.probe ?? { url, text: '正常页面内容', hasModal: false };
      if (code.includes(TEXT_KEY)) return {
        url, title: `页面${textN + 1}`, headings: [], lists: [], comments: [],
        blocks: s.blocks(++textN), scrollY: 100, innerHeight: 800,
      };
      if (code.includes(LINKS_KEY)) return (s.links ? s.links(++linksN) : []);
      return null;
    },
  };
}

async function waitIdle(timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (engine.state !== 'idle' && Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 30));
  }
}

const icp = {
  id: 'icp_e2e', industry: '机械制造', productLine: '精密加工设备',
  keywords: ['精密加工', '机械制造'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
};

const mkSite = (host: string, over: Record<string, unknown> = {}) => ({
  id: '', name: host, homepage: `https://${host}/`, type: 'media' as const,
  loginPolicy: 'none' as const, publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  ...over,
});

let events: B2bCruiseEvent[] = [];

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_icp;');
  void b2bIcpReplace(icp as never);
  __resetLoginStateForTests();
  events = [];
  setCruiseEventSender((ev) => events.push(ev));
  engine.wcProvider = () => null;
});

afterEach(async () => {
  try { engine.stop(); } catch { /* idle */ }
  await waitIdle(500);
});

async function seedSites(hosts: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const h of hosts) ids.push(siteSave(mkSite(h)).id);
  return ids;
}

describe('引擎全链（mock webContents）', () => {
  it('T-08-074 快乐路径：两站轮转、逐页 digest、弱关联入库', async () => {
    const ids = await seedSites(['s1.test', 's2.test']);
    engine.wcProvider = () => makeWc({
      's1.test': {
        blocks: (n) => [`站点1第${n}页：东莞市华信五金制品有限公司承接精密加工订单`],
        links: (n) => (n === 1 ? [{ label: '下一页产品列表', href: 'https://s1.test/list2' }] : []),
      },
      's2.test': {
        blocks: (n) => [`站点2第${n}页：苏州市恒达精密部件有限公司主营精密加工`],
        links: () => [],
      },
    });
    const s = await engine.start({
      siteIds: ids,
      webContentsId: 1,
      config: { perSitePages: 2, allowSearchFill: false, aiSummaryMode: 'off' },
      __sleepMs: 0,
    });
    expect(s.siteQueue).toEqual(ids);
    await waitIdle();
    expect(engine.state).toBe('idle');
    const rows = getDb().prepare('SELECT name, relevance FROM b2b_companies').all() as Array<{ name: string; relevance?: string }>;
    expect(rows.some((r) => r.name.includes('华信五金制品有限公司'))).toBe(true);
    expect(rows.every((r) => r.relevance !== 'noise')).toBe(true);
    const logs = getDb().prepare(`SELECT action, COUNT(*) c FROM b2b_browse_logs GROUP BY action`).all() as Array<{ action: string; c: number }>;
    const byAction = Object.fromEntries(logs.map((l) => [l.action, l.c]));
    expect(byAction['session-start']).toBe(1);
    expect(byAction['site-enter']).toBe(2);
    expect(byAction['summarized']).toBeGreaterThan(0);
    expect(events.some((e) => e.message.includes('巡航结束'))).toBe(true);
  });

  it('T-08-075 登录墙链路：墙→无公共页→换站，会话不终止', async () => {
    const ids = await seedSites(['wall.test', 'ok.test']);
    // wall.test 设为 optional 才会跑判据
    getDb().prepare(`UPDATE b2b_sites SET login_policy='optional' WHERE homepage='https://wall.test/'`).run();
    engine.wcProvider = () => makeWc({
      'wall.test': {
        probe: { url: 'https://wall.test/passport', text: '扫码登录 请先登录', hasModal: true },
        blocks: () => ['不应被读取'],
      },
      'ok.test': { blocks: (n) => [`正常站第${n}页：佛山市凯锐工具制造厂精密加工`] },
    });
    await engine.start({ siteIds: ids, webContentsId: 1, config: { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off' }, __sleepMs: 0 });
    await waitIdle();
    const logs = getDb().prepare(`SELECT action, reason FROM b2b_browse_logs WHERE action IN ('login-wall','rerouted')`).all() as Array<{ action: string; reason: string }>;
    expect(logs.some((l) => l.action === 'login-wall')).toBe(true);
    const companies = getDb().prepare('SELECT name FROM b2b_companies').all() as Array<{ name: string }>;
    expect(companies.some((c) => c.name.includes('凯锐工具制造厂'))).toBe(true);
    expect(getSessionStatus()).toBe('finished');
  });

  it('T-08-076 风控冷却：命中→跳站（绝不硬闯）', async () => {
    const ids = await seedSites(['risk.test', 'safe.test']);
    getDb().prepare(`UPDATE b2b_sites SET login_policy='optional' WHERE homepage='https://risk.test/'`).run();
    engine.wcProvider = () => makeWc({
      'risk.test': {
        probe: { url: 'https://risk.test/captcha', text: '安全验证 拖动滑块 访问过于频繁', hasModal: false },
        blocks: () => ['不应被读取'],
      },
      'safe.test': { blocks: (n) => [`安全站第${n}页：宁波市隆盛机械有限公司机械制造`] },
    });
    await engine.start({ siteIds: ids, webContentsId: 1, config: { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off' }, __sleepMs: 0 });
    await waitIdle();
    expect((getDb().prepare(`SELECT COUNT(*) c FROM b2b_browse_logs WHERE action='cooldown'`).get() as { c: number }).c).toBe(1);
    expect(events.some((e) => e.level === 'error' && e.message.includes('风控'))).toBe(true);
    expect(getSessionStatus()).toBe('finished');
  });

  it('T-08-078 预算耗尽：perSitePages 生效 + 每站预算日志', async () => {
    const ids = await seedSites(['b1.test']);
    engine.wcProvider = () => makeWc({
      'b1.test': {
        blocks: (n) => [`预算站第${n}页：东莞市华信五金制品有限公司精密加工订单${n}`],
        links: (n) => [{ label: `精密加工产品列表第${n + 1}页`, href: `https://b1.test/p${n + 1}` }],
      },
    });
    await engine.start({ siteIds: ids, webContentsId: 1, config: { perSitePages: 3, allowSearchFill: false, aiSummaryMode: 'off' }, __sleepMs: 0 });
    await waitIdle();
    expect(getSessionStats().pages).toBe(3);
    expect((getDb().prepare(`SELECT COUNT(*) c FROM b2b_browse_logs WHERE action='skipped-budget'`).get() as { c: number }).c).toBe(1);
  });

  it('回环防护：同页变体链接（#fragment）不重复浏览（真机"一直看同一页"回归）', async () => {
    // 复现：SPA 页面 tab/筛选链接全是同页 hash 变体，且每次取文都有"新"内容
    // （滚动出新卡片）→ 旧代码零收益防护不触发，5 页预算全耗在同一页
    const ids = await seedSites(['loop.test']);
    engine.wcProvider = () => makeWc({
      'loop.test': {
        blocks: (n) => [`同页第${n}次读取：华信五金精密加工新卡片${n}`],
        links: () => [{ label: '精密加工精选', href: `https://loop.test/#tab${Math.floor(Math.random() * 1e9)}` }],
      },
    });
    await engine.start({ siteIds: ids, webContentsId: 1, config: { perSitePages: 5, allowSearchFill: false, aiSummaryMode: 'off' }, __sleepMs: 0 });
    await waitIdle();
    const urls = getDb().prepare(`SELECT url FROM b2b_browse_logs WHERE action='page-loaded'`).all() as Array<{ url: string }>;
    const distinct = new Set(urls.map((u) => u.url.split('#')[0].replace(/\/+$/, '')));
    expect(distinct.size).toBe(1);      // 只有同一个页面
    expect(urls.length).toBe(1);        // 只读一次（旧代码读 5 次）
    expect(getSessionStats().pages).toBe(1);
    expect(events.some((e) => e.message.includes('巡航结束'))).toBe(true); // 会话正常收尾
  });

  it('回环防护：搜索兜底不重复构造已看过的结果页（换关键词推进）', async () => {
    const ids = await seedSites(['www.baidu.com']);
    let cur = 'https://www.baidu.com/';
    let n = 0;
    engine.wcProvider = () => ({
      getURL: () => cur,
      isDestroyed: () => false,
      async loadURL(u: string) { cur = u; },
      async executeJavaScript(code: string) {
        if (code.trim() === 'document.readyState') return 'complete';
        if (code.includes('hasModal')) return { url: cur, text: '正常页面', hasModal: false };
        if (code.includes('headings')) {
          return { url: cur, title: `结果${++n}`, headings: [], lists: [], comments: [], blocks: [`结果页新卡片${n}：华信精密加工`], scrollY: 1, innerHeight: 2 };
        }
        if (code.includes('a[href]')) return []; // 结果页无可跳链接
        return null;
      },
    });
    await engine.start({ siteIds: ids, webContentsId: 1, config: { perSitePages: 5, aiSummaryMode: 'off' }, __sleepMs: 0 });
    await waitIdle();
    const urls = getDb().prepare(`SELECT url FROM b2b_browse_logs WHERE action='page-loaded'`).all() as Array<{ url: string }>;
    // 首页 + 各关键词结果页各一次，无重复
    const distinct = new Set(urls.map((u) => u.url.split('#')[0].replace(/\/+$/, '')));
    expect(distinct.size).toBe(urls.length);
    expect(urls.length).toBeGreaterThanOrEqual(2); // 首页 + 至少一个搜索结果页
    expect(urls.some((u) => u.url.includes('/s?wd='))).toBe(true);
  });

  it('T-08-085 暂停/恢复/停止：afterSite 钩子确定性驱动', async () => {
    const ids = await seedSites(['p1.test', 'p2.test', 'p3.test']);
    for (const h of ['p1.test', 'p2.test', 'p3.test']) {
      getDb().prepare(`UPDATE b2b_sites SET login_policy='none' WHERE homepage=?`).run(`https://${h}/`);
    }
    engine.wcProvider = () => makeWc({
      'p1.test': { blocks: (n) => [`暂停站1第${n}页内容：精密加工`] },
      'p2.test': { blocks: (n) => [`暂停站2第${n}页内容：精密加工`] },
      'p3.test': { blocks: (n) => [`暂停站3第${n}页内容：精密加工`] },
    });
    void engine.start({
      siteIds: ids, webContentsId: 1,
      config: { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off' },
      __sleepMs: 0,
      __afterSite: async (idx) => {
        if (idx === 0) {
          engine.pause();
          expect(getSessionStatus()).toBe('paused');
          engine.resume();
        }
        if (idx === 1) {
          engine.stop();
        }
      },
    });
    await waitIdle();
    expect(getSessionStatus()).toBe('stopped');
    // 停止后 p3 未浏览
    const sites = getDb().prepare(`SELECT site_id, COUNT(*) c FROM b2b_browse_logs WHERE action='page-loaded' GROUP BY site_id`).all() as Array<{ site_id: string; c: number }>;
    expect(sites.length).toBe(2);
  });

  it('T-08-048 每日频次计数与上限标记', () => {
    const id = 'site_freq';
    for (let i = 0; i < 3; i++) bumpDaily(id);
    expect(dailyCount(id)).toBe(3);
    expect((getDb().prepare(`SELECT value FROM b2b_meta WHERE key=?`).get(dailyKey(id)) as { value: string }).value).toBe('3');
  });
});

// —— 辅助：读会话状态/统计 ——
import { getSession as _getSession, listSessions as _listSessions } from '../../electron/services/browse-logger';
function getSessionStatus(): string | null {
  const sid = _listSessions(1)[0]?.id;
  return sid ? _getSession(sid)!.status : null;
}
function getSessionStats(): { pages: number } {
  const sid = _listSessions(1)[0]?.id;
  const row = sid ? _getSession(sid)! : null;
  return { pages: (row?.stats?.pages as number | undefined) ?? 0 };
}
