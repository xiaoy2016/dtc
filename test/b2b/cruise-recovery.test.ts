/**
 * FR-F4 T-F4-003：断点续跑与数据核对（ADR-0012）。
 * 验收口径（FR-F4.2）：重启/异常退出后读检查点核对实际数据状态，只续未完成/失败节点——
 * 每个崩溃窗口模拟：恢复后 digest 无重复、线索无重复、无静默丢失。
 *
 * 崩溃窗口矩阵（设计 §3.2）：
 *  A. 异常退出语义：running 残留 → interrupted（保留恢复对象，不再标 stopped）
 *  B. digest 落库后、检查点 done 前：fact 补齐意向，跳过重读（digest 不重复）
 *  C. 线索入库后、检查点 done 前：upsert 幂等重跑（线索不重复）
 *  D. 详情页读取后、digest 落库前：无 fact → 重读（无丢失）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace, b2bCkptUpsert, b2bCkptListBySession } from '../../client/services/sqlite';
import { siteSave } from '../../client/services/b2b-sites';
import { saveDigest, __resetThrottleForTests } from '../../client/services/browse-logger';
import { engine, setCruiseEventSender } from '../../client/services/b2b/cruise-engine';
import { __resetLoginStateForTests } from '../../client/services/b2b-login';
import type { EngineWc } from '../../client/services/b2b/cruise-engine';

const LOGIN_KEY = 'hasModal';
const TEXT_KEY = 'headings';
const LINKS_KEY = 'a[href]';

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

async function waitIdle(timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (engine.state !== 'idle' && Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 30));
  }
}

const icp = {
  id: 'icp_rec', industry: '机械制造', productLine: '精密加工设备',
  keywords: ['精密加工', '机械制造'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
};

const COMPANY_BLOCK = '东莞市华信五金制品有限公司承接精密加工订单';

function mkSite(host: string): { id: string; name: string; homepage: string; type: 'media'; loginPolicy: 'none'; publicPaths: string[]; enabled: boolean; createdAt: string } {
  return {
    id: '', name: host, homepage: `https://${host}/`, type: 'media',
    loginPolicy: 'none', publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  };
}

/** 构造崩溃残留会话（interrupted）+ 检查点行 */
function seedCrashSession(sessionId: string, siteId: string, cfg: Record<string, unknown>): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, current_site_id, started_at, stats, run_seq)
       VALUES (?, 'interrupted', ?, ?, ?, ?, ?, 1)`
    )
    .run(sessionId, JSON.stringify(cfg), JSON.stringify([siteId]), siteId, new Date().toISOString(), JSON.stringify({ pages: 1 }));
}

let events: unknown[] = [];

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_cruise_checkpoints; DELETE FROM b2b_icp;');
  void b2bIcpReplace(icp as never);
  __resetLoginStateForTests();
  __resetThrottleForTests();
  events = [];
  setCruiseEventSender((ev) => events.push(ev));
  engine.wcProvider = () => null;
  engine.__resetForTests();
});

afterEach(async () => {
  try { engine.stop(); } catch { /* idle */ }
  await waitIdle(500);
});

const RECOVER_CFG = { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off', globalMinutes: 30, perSiteMinutes: 30, detailsPerKeyword: 3 };

describe('FR-F4 断点续跑（T-F4-003，ADR-0012）', () => {
  it('A · 异常退出语义：running 残留 → interrupted（保留恢复对象）', async () => {
    const site = siteSave(mkSite('a1.test'));
    getDb()
      .prepare(`INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, started_at, stats)
                VALUES ('sess_old', 'running', '{}', '[]', '2026-01-01T00:00:00.000Z', '{}')`)
      .run();
    engine.wcProvider = () => makeWc({ 'a1.test': { blocks: () => ['站点介绍普通内容'], links: () => [] } });
    await engine.start({
      siteIds: [site.id], webContentsId: 1,
      config: { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off' }, __sleepMs: 0,
    });
    await waitIdle();
    const old = getDb().prepare(`SELECT status FROM b2b_browse_sessions WHERE id = 'sess_old'`).get() as { status: string };
    expect(old.status).toBe('interrupted'); // 不再标 stopped——恢复对象保留
  });

  it('B · digest 落库后、检查点 done 前崩溃：fact 补齐意向，跳过重读无重复', async () => {
    const site = siteSave(mkSite('b1.test'));
    const digestId = saveDigest({
      url: 'https://b1.test/p1', title: 'p1',
      blocks: [COMPANY_BLOCK], keywordsHit: ['精密加工'], relevancePre: 80,
    });
    seedCrashSession('sess_b', site.id, RECOVER_CFG);
    b2bCkptUpsert({ sessionId: 'sess_b', siteId: site.id, stage: 'detail-page', url: 'https://b1.test/p1', status: 'incomplete' });

    engine.wcProvider = () => makeWc({ 'b1.test': { blocks: () => ['站点介绍普通内容'], links: () => [] } });
    engine.resume();
    await waitIdle();

    // 意向补齐：detail/digest/leads 三段均 done
    const ckpts = b2bCkptListBySession('sess_b');
    const dp = ckpts.find((c) => c.stage === 'detail-page' && c.url === 'https://b1.test/p1');
    expect(dp?.status).toBe('done');
    const ds = ckpts.find((c) => c.stage === 'digest-saved' && c.url === 'https://b1.test/p1');
    expect(ds?.status).toBe('done');
    expect(ds?.payload.digestId).toBe(digestId);
    const li = ckpts.find((c) => c.stage === 'leads-ingested' && c.url === 'https://b1.test/p1');
    expect(li?.status).toBe('done');
    expect(li?.payload.created).toBeGreaterThanOrEqual(1);
    // digest 无重复：仍只有崩溃前那 1 行（重入库走 ingestPage，不重读页面）
    const digestRows = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_page_digests WHERE url = 'https://b1.test/p1'`).get() as { n: number };
    expect(digestRows.n).toBe(1);
    // 线索无重复
    const companies = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_companies WHERE name LIKE '%华信%'`).get() as { n: number };
    expect(companies.n).toBe(1);
  });

  it('C · 线索入库后、检查点 done 前崩溃：upsert 幂等重跑，线索不重复', async () => {
    const site = siteSave(mkSite('c1.test'));
    const digestId = saveDigest({
      url: 'https://c1.test/p1', title: 'p1',
      blocks: [COMPANY_BLOCK], keywordsHit: ['精密加工'], relevancePre: 80,
    });
    // 第一轮恢复：digest 已落库、入库未 done → 重入库 created=1（公司首次写入）
    seedCrashSession('sess_c1', site.id, RECOVER_CFG);
    b2bCkptUpsert({ sessionId: 'sess_c1', siteId: site.id, stage: 'detail-page', url: 'https://c1.test/p1', status: 'incomplete' });
    engine.wcProvider = () => makeWc({ 'c1.test': { blocks: () => ['站点介绍普通内容'], links: () => [] } });
    engine.resume();
    await waitIdle();
    const companies1 = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_companies WHERE name LIKE '%华信%'`).get() as { n: number };
    expect(companies1.n).toBe(1);

    // 第二轮恢复（模拟再次崩溃在同一页）：公司已存在 → upsert 幂等 created=0，线索不重复
    seedCrashSession('sess_c2', site.id, RECOVER_CFG);
    b2bCkptUpsert({ sessionId: 'sess_c2', siteId: site.id, stage: 'detail-page', url: 'https://c1.test/p1', status: 'incomplete' });
    engine.__resetForTests();
    engine.resume();
    await waitIdle();

    const ckpts = b2bCkptListBySession('sess_c2');
    const li = ckpts.find((c) => c.stage === 'leads-ingested' && c.url === 'https://c1.test/p1');
    expect(li?.status).toBe('done');
    expect(li?.payload.created).toBe(0); // 已存在 → 重跑入库零新增
    const companies2 = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_companies WHERE name LIKE '%华信%'`).get() as { n: number };
    expect(companies2.n).toBe(1);
  });

  it('D · 详情页读取后、digest 落库前崩溃：无 fact → 恢复后重读（无丢失、无回环）', async () => {
    const site = siteSave(mkSite('d1.test'));
    seedCrashSession('sess_d', site.id, { ...RECOVER_CFG, perSitePages: 2 });
    // 崩溃前：首页已成功（done），p2 正在读取时崩溃（incomplete，无 digest fact）
    b2bCkptUpsert({ sessionId: 'sess_d', siteId: site.id, stage: 'detail-page', url: 'https://d1.test/', status: 'done' });
    b2bCkptUpsert({ sessionId: 'sess_d', siteId: site.id, stage: 'detail-page', url: 'https://d1.test/p2', status: 'incomplete' });

    engine.wcProvider = () => makeWc({
      'd1.test': {
        blocks: () => ['站点介绍普通内容'],
        links: (n) => (n === 1 ? [{ label: '产品页', href: 'https://d1.test/p2' }] : []),
      },
    });
    engine.resume();
    await waitIdle();

    // p2 重读成功：digest 落库（无丢失）
    const p2Rows = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_page_digests WHERE url = 'https://d1.test/p2'`).get() as { n: number };
    expect(p2Rows.n).toBe(1);
    const ckpts = b2bCkptListBySession('sess_d');
    expect(ckpts.find((c) => c.stage === 'detail-page' && c.url === 'https://d1.test/p2')?.status).toBe('done');
    expect(ckpts.find((c) => c.stage === 'digest-saved' && c.url === 'https://d1.test/p2')?.status).toBe('done');
    // 恰好重读一次（回环防护不重复浏览），已成功页未重读
    const p2Logs = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_browse_logs WHERE url LIKE '%p2%' AND action = 'page-loaded'`).get() as { n: number };
    expect(p2Logs.n).toBe(1);
  });
});
