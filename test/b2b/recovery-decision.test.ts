/**
 * FR-F4 T-F4-005：恢复决策 IPC 与前端决策卡（ADR-0014）。
 * 验收口径（FR-F4.4）：恢复是用户显式决策（引擎永不静默续跑）；
 * 三选项行为与影响说明符合设计 §5；登录态/风控红线优先——冷却中「继续」不提供；
 * 恢复执行不绕过登录/验证码/风控规则（红线沿用 probePage 既有路径，见 cruise-recovery 用例）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace, b2bCkptUpsert, b2bCkptListBySession } from '../../client/services/sqlite';
import { siteSave } from '../../client/services/b2b-sites';
import { saveDigest, __resetThrottleForTests } from '../../client/services/browse-logger';
import { engine } from '../../client/services/b2b/cruise-engine';
import { recoveryList, recoveryDecide } from '../../client/services/b2b-v3';
import { reportWallHit, __resetLoginStateForTests } from '../../client/services/b2b-login';
import type { EngineWc } from '../../client/services/b2b/cruise-engine';

const LOGIN_KEY = 'hasModal';
const TEXT_KEY = 'headings';
const LINKS_KEY = 'a[href]';

function makeWc(blockFor: (url: string, n: number) => string[], links: (n: number) => Array<{ label: string; href: string; context?: string }>): EngineWc {
  let url = 'about:blank';
  let textN = 0;
  let linksN = 0;
  return {
    getURL: () => url,
    isDestroyed: () => false,
    async loadURL(target: string) { url = target; },
    async executeJavaScript(code: string) {
      if (code.trim() === 'document.readyState') return 'complete';
      if (code.includes(LOGIN_KEY)) return { url, text: '正常页面内容', hasModal: false };
      if (code.includes(TEXT_KEY)) return {
        url, title: `页面${textN + 1}`, headings: [], lists: [], comments: [],
        blocks: blockFor(url, ++textN), scrollY: 100, innerHeight: 800,
      };
      if (code.includes(LINKS_KEY)) return links(++linksN);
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
  id: 'icp_r5', industry: '机械制造', productLine: '精密加工设备',
  keywords: ['精密加工', '机械制造'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
};

const COMPANY_BLOCK = '东莞市华信五金制品有限公司承接精密加工订单';

function mkSite(host: string): { id: string; name: string; homepage: string; type: 'media'; loginPolicy: 'none'; publicPaths: string[]; enabled: boolean; createdAt: string } {
  return {
    id: '', name: host, homepage: `https://${host}/`, type: 'media',
    loginPolicy: 'none', publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  };
}

/** 构造崩溃残留会话（interrupted / paused）+ 检查点行 */
function seedCrashSession(sessionId: string, siteId: string, status = 'interrupted', cfg: Record<string, unknown> = RECOVER_CFG): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, current_site_id, started_at, stats, run_seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(sessionId, status, JSON.stringify(cfg), JSON.stringify([siteId]), siteId, new Date().toISOString(), JSON.stringify({ pages: 1 }));
}

const RECOVER_CFG = { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off', globalMinutes: 30, perSiteMinutes: 30, detailsPerKeyword: 3 };

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_cruise_checkpoints; DELETE FROM b2b_icp;');
  void b2bIcpReplace(icp as never);
  __resetLoginStateForTests();
  __resetThrottleForTests();
  engine.wcProvider = () => null;
  engine.__resetForTests();
});

afterEach(async () => {
  try { engine.stop(); } catch { /* idle */ }
  await waitIdle(500);
});

describe('恢复决策清单 recoveryList（T-F4-005，ADR-0014）', () => {
  it('列出 interrupted/paused 残留会话 + 节点四态统计 + 未完成节点数', () => {
    const site = siteSave(mkSite('rl1.test'));
    seedCrashSession('sess_int', site.id, 'interrupted');
    seedCrashSession('sess_pau', site.id, 'paused');
    b2bCkptUpsert({ sessionId: 'sess_int', siteId: site.id, stage: 'detail-page', url: 'https://rl1.test/', status: 'done' });
    b2bCkptUpsert({ sessionId: 'sess_int', siteId: site.id, stage: 'detail-page', url: 'https://rl1.test/p1', status: 'incomplete' });
    b2bCkptUpsert({ sessionId: 'sess_int', siteId: site.id, stage: 'detail-page', url: 'https://rl1.test/p2', status: 'failed' });
    b2bCkptUpsert({ sessionId: 'sess_int', siteId: site.id, stage: 'digest-saved', url: 'https://rl1.test/', status: 'done' });

    const items = recoveryList();
    expect(items.length).toBe(2);
    const it = items.find((x) => x.session.id === 'sess_int')!;
    expect(it.pendingCount).toBe(2); // incomplete + failed
    const dp = it.nodes.find((n) => n.stage === 'detail-page')!;
    expect(dp.done).toBe(1);
    expect(dp.incomplete).toBe(1);
    expect(dp.failed).toBe(1);
    // 无冷却：继续选项可用
    expect(it.continueBlocked).toBe(false);
    expect(items.find((x) => x.session.id === 'sess_pau')!).toBeTruthy();
  });

  it('红线：队列站点处于风控冷却 → continueBlocked=true，「继续」不提供', () => {
    const site = siteSave(mkSite('rl2.test'));
    seedCrashSession('sess_cool', site.id, 'paused');
    // 窗口内 3 次墙 → 冷却 30 分钟（ADR-0014：登录态探测未通过不提供继续选项）
    reportWallHit(site.id);
    reportWallHit(site.id);
    reportWallHit(site.id);

    const items = recoveryList();
    const it = items.find((x) => x.session.id === 'sess_cool')!;
    expect(it.continueBlocked).toBe(true);
    expect(it.blockReason).toContain('风控冷却');
  });
});

describe('恢复决策执行 recoveryDecide（T-F4-005，ADR-0014）', () => {
  it('terminate：会话置 stopped，检查点保留，不执行任何浏览', async () => {
    const site = siteSave(mkSite('rd1.test'));
    seedCrashSession('sess_t', site.id);
    b2bCkptUpsert({ sessionId: 'sess_t', siteId: site.id, stage: 'detail-page', url: 'https://rd1.test/p1', status: 'incomplete' });

    const result = await recoveryDecide('terminate');
    expect(result).toBeNull();
    const row = getDb().prepare(`SELECT status FROM b2b_browse_sessions WHERE id = 'sess_t'`).get() as { status: string };
    expect(row.status).toBe('stopped');
    // 检查点保留（可后续再决策）
    expect(b2bCkptListBySession('sess_t').length).toBe(1);
    // 引擎未跑（无浏览日志）
    const logs = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_browse_logs WHERE action = 'page-loaded'`).get() as { n: number };
    expect(logs.n).toBe(0);
  });

  it('restart-incomplete：未完成节点置回待执行 → 即使 digest 已落库也重读；线索按公司幂等不重复', async () => {
    const site = siteSave(mkSite('rd2.test'));
    // 崩溃前：p1 已读取、digest 已落库，但检查点未写 done（incomplete + 有 fact）
    const digestId = saveDigest({
      url: 'https://rd2.test/p1', title: 'p1',
      blocks: [COMPANY_BLOCK], keywordsHit: ['精密加工'], relevancePre: 80,
    });
    expect(digestId).toBeTruthy();
    seedCrashSession('sess_ri', site.id, 'interrupted', { ...RECOVER_CFG, perSitePages: 2 });
    b2bCkptUpsert({ sessionId: 'sess_ri', siteId: site.id, stage: 'detail-page', url: 'https://rd2.test/p1', status: 'incomplete' });

    engine.wcProvider = () => makeWc(
      (u) => (u.includes('/p1') ? [COMPANY_BLOCK] : ['站点介绍普通内容']),
      (n) => (n === 1 ? [{ label: '产品页', href: 'https://rd2.test/p1' }] : []),
    );
    // 恢复路径不经 start()：手动注入零等待（nap/拟人停顿走 testSleepMs）
    (engine as unknown as { testSleepMs?: number }).testSleepMs = 0;
    const info = await recoveryDecide('restart-incomplete');
    expect(info?.id).toBe('sess_ri');
    await waitIdle();

    // 重读发生：p1 的 digest 重新生成（旧行保留 → 同 url 2 行，消费侧按 url_hash 取行）
    const digestRows = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_page_digests WHERE url = 'https://rd2.test/p1'`).get() as { n: number };
    expect(digestRows.n).toBe(2);
    // 线索按公司幂等：仍只有 1 条
    const companies = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_companies WHERE name LIKE '%华信%'`).get() as { n: number };
    expect(companies.n).toBe(1);
    // 检查点收口：p1 重新走完 → done
    const dp = b2bCkptListBySession('sess_ri').find((c) => c.stage === 'detail-page' && c.url === 'https://rd2.test/p1');
    expect(dp?.status).toBe('done');
  });

  it('非法 mode 拒绝执行', async () => {
    await expect(recoveryDecide('auto-continue' as never)).rejects.toThrow(/未知恢复决策/);
  });
});
