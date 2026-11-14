/**
 * FR-F4 T-F4-006：FR-F4 收口——崩溃矩阵 × 恢复决策 × 红线 全链路集成（ADR-0012/0014）。
 *
 * 串联验证（W6 四条验收的集成面）：
 *  F4.2+决策卡：interrupted 残留 → recoveryDecide('continue') → 核对算法重读未完成页 → 五类 stage 节点闭环可查（F4.1）、digest/线索无重复；
 *  F4.4 红线：恢复后重新进入站点命中风控页 → 冷却跳站（绝不硬闯：loadURL 仅一次、零重试），未完成检查点保持原状交由下次决策。
 * （崩溃窗口 B/C/D 单项矩阵见 cruise-recovery.test.ts；重试分类见 retry-policy.test.ts；决策三选项见 recovery-decision.test.ts）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace, b2bCkptUpsert, b2bCkptListBySession } from '../../client/services/sqlite';
import { siteSave } from '../../client/services/b2b-sites';
import { __resetThrottleForTests } from '../../client/services/browse-logger';
import { engine, setCruiseEventSender } from '../../client/services/b2b/cruise-engine';
import { recoveryList, recoveryDecide } from '../../client/services/b2b-v3';
import { __resetLoginStateForTests } from '../../client/services/b2b-login';
import type { EngineWc } from '../../client/services/b2b/cruise-engine';

const LOGIN_KEY = 'hasModal';
const TEXT_KEY = 'headings';
const LINKS_KEY = 'a[href]';

interface WcSpec {
  /** 按 URL 给页面文本（风控测试用：返回含「安全验证」文案即触发红线路径） */
  blockFor: (url: string, n: number) => string[];
  links?: (n: number) => Array<{ label: string; href: string; context?: string }>;
  /** 探针文案（缺省正常页面；风控页 = 含安全验证/滑块/验证码） */
  probeText?: string;
}

function makeWc(spec: WcSpec): EngineWc & { loadCalls: () => number } {
  let url = 'about:blank';
  let textN = 0;
  let linksN = 0;
  let loadCalls = 0;
  return {
    getURL: () => url,
    isDestroyed: () => false,
    loadCalls: () => loadCalls,
    async loadURL(target: string) { loadCalls += 1; url = target; },
    async executeJavaScript(code: string) {
      if (code.trim() === 'document.readyState') return 'complete';
      if (code.includes(LOGIN_KEY)) return { url, text: spec.probeText ?? '正常页面内容', hasModal: false };
      if (code.includes(TEXT_KEY)) return {
        url, title: `页面${textN + 1}`, headings: [], lists: [], comments: [],
        blocks: spec.blockFor(url, ++textN), scrollY: 100, innerHeight: 800,
      };
      if (code.includes(LINKS_KEY)) return (spec.links ? spec.links(++linksN) : []);
      return null;
    },
  };
}

async function waitIdle(timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (engine.state !== 'idle' && Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 30));
  }
}

const icp = {
  id: 'icp_r6', industry: '机械制造', productLine: '精密加工设备',
  keywords: ['精密加工', '机械制造'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
};

const COMPANY_BLOCK = '东莞市华信五金制品有限公司承接精密加工订单';

function mkSite(host: string): { id: string; name: string; homepage: string; type: 'media'; loginPolicy: 'none'; publicPaths: string[]; enabled: boolean; createdAt: string } {
  return {
    id: '', name: host, homepage: `https://${host}/`, type: 'media',
    loginPolicy: 'none', publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  };
}

function seedCrashSession(sessionId: string, siteId: string, cfg: Record<string, unknown>): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, current_site_id, started_at, stats, run_seq)
       VALUES (?, 'interrupted', ?, ?, ?, ?, ?, 1)`
    )
    .run(sessionId, JSON.stringify(cfg), JSON.stringify([siteId]), siteId, new Date().toISOString(), JSON.stringify({ pages: 1 }));
}

const CFG = { perSitePages: 2, allowSearchFill: false, aiSummaryMode: 'off', globalMinutes: 30, perSiteMinutes: 30, detailsPerKeyword: 3 };

let events: Array<{ phase: string; level: string; message: string }>;

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_cruise_checkpoints; DELETE FROM b2b_icp;');
  void b2bIcpReplace(icp as never);
  __resetLoginStateForTests();
  __resetThrottleForTests();
  events = [];
  engine.wcProvider = () => null;
  engine.__resetForTests();
  // 恢复路径不经 start()：手动注入零等待
  (engine as unknown as { testSleepMs?: number }).testSleepMs = 0;
  setCruiseEventSender((ev) => events.push(ev as { phase: string; level: string; message: string }));
});

afterEach(async () => {
  try { engine.stop(); } catch { /* idle */ }
  await waitIdle(500);
});

describe('FR-F4 全链路收口（T-F4-006）', () => {
  it('崩溃残留 → 决策卡 continue → 重读未完成页 → 检查点闭环（F4.1）+ digest/线索无重复（F4.2）', async () => {
    const site = siteSave(mkSite('e2e1.test'));
    seedCrashSession('sess_e2e', site.id, CFG);
    // 崩溃前：首页已看完（done），p1 读取中崩溃（incomplete，无 digest fact → 核对判定重读）
    b2bCkptUpsert({ sessionId: 'sess_e2e', siteId: site.id, stage: 'detail-page', url: 'https://e2e1.test/', status: 'done' });
    b2bCkptUpsert({ sessionId: 'sess_e2e', siteId: site.id, stage: 'detail-page', url: 'https://e2e1.test/p1', status: 'incomplete' });

    const wc = makeWc({
      blockFor: (u) => (u.includes('/p1') ? [COMPANY_BLOCK] : ['站点介绍普通内容']),
      links: (n) => (n === 1 ? [{ label: '产品页', href: 'https://e2e1.test/p1' }] : []),
    });
    engine.wcProvider = () => wc;

    // 决策卡口径：清单可见残留会话 → 用户选「继续」
    const items = recoveryList();
    expect(items.find((x) => x.session.id === 'sess_e2e')?.pendingCount).toBe(1);
    const info = await recoveryDecide('continue', 1);
    expect(info?.id).toBe('sess_e2e');
    await waitIdle();

    // F4.1：detail-page 三节点全 done（检查点闭环可查）
    const ckpts = b2bCkptListBySession('sess_e2e');
    for (const u of ['https://e2e1.test/', 'https://e2e1.test/p1']) {
      expect(ckpts.find((c) => c.stage === 'detail-page' && c.url === u)?.status).toBe('done');
    }
    // digest-saved / leads-ingested 闭环
    expect(ckpts.find((c) => c.stage === 'digest-saved' && c.url === 'https://e2e1.test/p1')?.status).toBe('done');
    const li = ckpts.find((c) => c.stage === 'leads-ingested' && c.url === 'https://e2e1.test/p1');
    expect(li?.status).toBe('done');
    expect(li?.payload.created).toBeGreaterThanOrEqual(1);
    // F4.2：p1 重读恰一次，digest 无重复、线索无重复
    expect(wc.loadCalls()).toBe(2); // 首页 + p1（首页恢复时不再重读：done 节点进 triedUrls）
    const digestRows = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_page_digests WHERE url = 'https://e2e1.test/p1'`).get() as { n: number };
    expect(digestRows.n).toBe(1);
    const companies = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_companies WHERE name LIKE '%华信%'`).get() as { n: number };
    expect(companies.n).toBe(1);
    const row = getDb().prepare(`SELECT status FROM b2b_browse_sessions WHERE id = 'sess_e2e'`).get() as { status: string };
    expect(row.status).toBe('finished');
  });

  it('F4.4 红线：恢复后重新进入命中风控页 → 冷却跳站零硬闯（loadURL 仅 1 次），未完成检查点保持原状', async () => {
    const site = siteSave(mkSite('e2e2.test'));
    seedCrashSession('sess_risk', site.id, CFG);
    b2bCkptUpsert({ sessionId: 'sess_risk', siteId: site.id, stage: 'detail-page', url: 'https://e2e2.test/', status: 'done' });
    b2bCkptUpsert({ sessionId: 'sess_risk', siteId: site.id, stage: 'detail-page', url: 'https://e2e2.test/p1', status: 'incomplete' });

    const wc = makeWc({
      blockFor: () => ['站点介绍普通内容'],
      probeText: '访问异常：安全验证，请拖动滑块完成验证',
    });
    engine.wcProvider = () => wc;

    await recoveryDecide('continue', 1);
    await waitIdle();

    // 红线路径：probePage 命中风控 → 冷却 + 跳站，绝不重试（loadURL 仅 entering 一次）
    expect(wc.loadCalls()).toBe(1);
    const cooldownLogs = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_browse_logs WHERE action = 'cooldown' AND session_id = 'sess_risk'`).get() as { n: number };
    expect(cooldownLogs.n).toBe(1);
    expect(events.some((e) => e.message.includes('风控') || e.message.includes('验证'))).toBe(true);
    // 未硬闯：p1 未被重读（page-loaded 零记录）、检查点保持 incomplete 交由下次决策
    const pageLoads = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_browse_logs WHERE action = 'page-loaded' AND session_id = 'sess_risk'`).get() as { n: number };
    expect(pageLoads.n).toBe(0);
    const dp = b2bCkptListBySession('sess_risk').find((c) => c.stage === 'detail-page' && c.url === 'https://e2e2.test/p1');
    expect(dp?.status).toBe('incomplete');
    // digest 未落库（没有绕过风控偷跑读取）
    const digestRows = getDb().prepare(`SELECT COUNT(*) AS n FROM b2b_page_digests WHERE url LIKE '%e2e2.test%'`).get() as { n: number };
    expect(digestRows.n).toBe(0);
    // 全冷却收尾（队列仅 1 站且被风控拦截）
    const row = getDb().prepare(`SELECT status FROM b2b_browse_sessions WHERE id = 'sess_risk'`).get() as { status: string };
    expect(row.status).toBe('stopped');
  });
});
