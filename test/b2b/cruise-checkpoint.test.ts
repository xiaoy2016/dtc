/**
 * FR-F4 T-F4-002：页级检查点数据模型与写入埋点（ADR-0011）。
 * 验收口径（FR-F4.1）：任一 session 可查询五类 stage 节点的 done/incomplete/failed（无行 = 待执行）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace, b2bCkptListBySession, b2bCkptUpsert } from '../../client/services/sqlite';
import { siteSave } from '../../client/services/b2b-sites';
import { engine, setCruiseEventSender } from '../../client/services/b2b/cruise-engine';
import { __resetLoginStateForTests } from '../../client/services/b2b-login';
import type { EngineWc } from '../../client/services/b2b/cruise-engine';

const LOGIN_KEY = 'hasModal';
const TEXT_KEY = 'headings';
const LINKS_KEY = "a[href]";

function makeWc(scripts: Record<string, { blocks: (n: number) => string[]; links?: (n: number) => Array<{ label: string; href: string; context?: string }> }>): EngineWc {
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
      if (code.trim() === 'document.readyState') return 'complete';
      const s = current();
      if (code.includes(LOGIN_KEY)) return { url, text: '正常页面内容', hasModal: false };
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
  id: 'icp_ckpt', industry: '机械制造', productLine: '精密加工设备',
  keywords: ['精密加工', '机械制造'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
};

const mkSite = (host: string, over: Record<string, unknown> = {}) => ({
  id: '', name: host, homepage: `https://${host}/`, type: 'media' as const,
  loginPolicy: 'none' as const, publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  ...over,
});

let events: unknown[] = [];

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_cruise_checkpoints; DELETE FROM b2b_icp;');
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

describe('FR-F4 页级检查点（T-F4-002）', () => {
  it('快乐路径：五类节点可查，detail/digest/leads 均 done，骨架两列落库', async () => {
    const site = siteSave(mkSite('s1.test'));
    engine.wcProvider = () => makeWc({
      's1.test': {
        blocks: (n) => [`第${n}页：东莞市华信五金制品有限公司承接精密加工订单`],
        links: (n) => (n === 1 ? [{ label: '下一页产品列表', href: 'https://s1.test/list2' }] : []),
      },
    });
    await engine.start({
      siteIds: [site.id], webContentsId: 1,
      config: { perSitePages: 2, allowSearchFill: false, aiSummaryMode: 'off' },
      __sleepMs: 0,
    });
    await waitIdle();
    expect(engine.state).toBe('idle');

    const session = getDb().prepare('SELECT id, stage_cursor, run_seq FROM b2b_browse_sessions ORDER BY started_at DESC LIMIT 1').get() as
      { id: string; stage_cursor: string | null; run_seq: number };
    expect(session.run_seq).toBe(1);
    expect(session.stage_cursor).toBeTruthy();

    const ckpts = b2bCkptListBySession(session.id);
    const of = (stage: string) => ckpts.filter((c) => c.stage === stage);

    // detail-page：首页 + list2 两页均 done
    expect(of('detail-page').length).toBe(2);
    expect(of('detail-page').every((c) => c.status === 'done')).toBe(true);
    // digest-saved：两页均 done 且带 digestId
    expect(of('digest-saved').length).toBe(2);
    expect(of('digest-saved').every((c) => c.status === 'done' && typeof c.payload.digestId === 'string')).toBe(true);
    // leads-ingested：均 done（ICP 命中 → created≥0；无搜索链路 → 无 keyword-search/result-page 行）
    expect(of('leads-ingested').every((c) => c.status === 'done')).toBe(true);
    expect(of('leads-ingested').some((c) => typeof c.payload.created === 'number')).toBe(true);
    expect(of('keyword-search').length).toBe(0);
    expect(of('result-page').length).toBe(0);
    // 唯一键：detail-page 每行 url 不同（url_hash 去重生效）
    const hashes = new Set(of('detail-page').map((c) => c.urlHash));
    expect(hashes.size).toBe(of('detail-page').length);
  });

  it('搜索链路：keyword-search done（url 模板）+ result-page done（详情队列 payload）', async () => {
    const site = siteSave(mkSite('www.baidu.com'));
    engine.wcProvider = () => makeWc({
      'baidu.com': {
        blocks: (n) => [`搜索结果第${n}页：深圳市恒锐精密加工有限公司`],
        // 取链第 2 次发生在结果页（第 1 次在首页）——详情链接必须出现在结果页
        links: (n) => (n === 2
          ? [{ label: '精密加工供应商详情', href: 'https://www.baidu.com/detail1', context: '精密加工' }]
          : []),
      },
    });
    await engine.start({
      siteIds: [site.id], webContentsId: 1,
      // 单关键词预算：避免预算内最后一个词在站收尾时停在 incomplete（属真实未完成态，FR-F4.2 处理）
      config: { perSitePages: 3, aiSummaryMode: 'off', searchKeywordsPerSite: 1 },
      __sleepMs: 0,
    });
    await waitIdle();

    const session = getDb().prepare('SELECT id FROM b2b_browse_sessions ORDER BY started_at DESC LIMIT 1').get() as { id: string };
    const ckpts = b2bCkptListBySession(session.id);
    const ks = ckpts.filter((c) => c.stage === 'keyword-search');
    const rp = ckpts.filter((c) => c.stage === 'result-page');
    expect(ks.length).toBeGreaterThan(0);
    expect(ks.every((c) => c.status === 'done' && c.payload.mode === 'url' && typeof c.payload.keyword === 'string')).toBe(true);
    expect(rp.length).toBeGreaterThan(0);
    expect(rp.every((c) => c.status === 'done' && Array.isArray(c.payload.details))).toBe(true); // T-F4-003：payload 存队列快照
  });

  it('死词：结果 0 条 → keyword-search failed，attempts 累计可查', async () => {
    const site = siteSave(mkSite('www.bing.com'));
    engine.wcProvider = () => makeWc({
      'bing.com': {
        blocks: (n) => [`结果页第${n}页：无匹配内容`],
        links: () => [],
      },
    });
    await engine.start({
      siteIds: [site.id], webContentsId: 1,
      config: { perSitePages: 5, aiSummaryMode: 'off', searchKeywordsPerSite: 1 },
      __sleepMs: 0,
    });
    await waitIdle();

    const session = getDb().prepare('SELECT id FROM b2b_browse_sessions ORDER BY started_at DESC LIMIT 1').get() as { id: string };
    const ks = b2bCkptListBySession(session.id).filter((c) => c.stage === 'keyword-search');
    expect(ks.length).toBeGreaterThan(0);
    expect(ks.every((c) => c.status === 'failed')).toBe(true);
    expect(ks.every((c) => c.payload.keyword === '精密加工')).toBe(true);
    expect(ks[0].attempts).toBeGreaterThanOrEqual(1);
    expect(ks[0].lastError).toBe('no-results');
  });

  it('UPSERT 语义：同节点重跑覆盖不追加，failed 状态翻转保留单行', () => {
    // 直接驱动数据层（引擎内 upsert 同一入口）：同 (session, stage, url_hash) 写三次不同状态
    getDb().exec(`INSERT INTO b2b_browse_sessions (id, status, started_at) VALUES ('sess_x', 'running', '2026-01-01T00:00:00.000Z')`);
    const arg = {
      sessionId: 'sess_x', siteId: 'st', stage: 'detail-page' as const, url: 'https://x.test/p1',
    };
    b2bCkptUpsert({ ...arg, status: 'incomplete' });
    b2bCkptUpsert({ ...arg, status: 'failed', lastError: 'navigate failed', bumpAttempts: true });
    b2bCkptUpsert({ ...arg, status: 'done' });
    const rows = b2bCkptListBySession('sess_x');
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('done');
    expect(rows[0].attempts).toBe(1); // done 翻转不再累加 attempts
    expect(rows[0].lastError).toBe(''); // UPSERT 覆盖：最后一次写入（done）的 last_error 生效
    // url_hash 与 digests 同源：含 hash 差异的 URL 同页同行
    b2bCkptUpsert({ ...arg, url: 'https://x.test/p1#frag', status: 'done' });
    expect(b2bCkptListBySession('sess_x').length).toBe(1);
  });
});
