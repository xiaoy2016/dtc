/**
 * FR-F4 T-F4-004：错误分类器与重试退避（ADR-0013）。
 * 验收口径（FR-F4.3）：
 *  - 分类器三档：网络超时/临时服务错误 → retryable；权限拒绝/参数非法/站点阻断 → fatal；
 *    空页/死词/回环 → skip；未知错误默认 retryable（宁可多试一次）
 *  - 指数退避：1s → 2s → 4s 封顶，共 MAX_RETRY_ATTEMPTS=3 次
 *  - 引擎集成：retryable 重试 3 次仍败 → attempts=3 记入检查点走跳站；
 *    fatal 不重试（attempts=1）；连续 3 站导航失败 → 暂停 + 播报人工检查
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/mock-electron';
import { getDb, b2bIcpReplace, b2bCkptListBySession } from '../../client/services/sqlite';
import { siteSave } from '../../client/services/b2b-sites';
import { __resetThrottleForTests } from '../../client/services/browse-logger';
import { engine, setCruiseEventSender } from '../../client/services/b2b/cruise-engine';
import type { EngineWc } from '../../client/services/b2b/cruise-engine';
import { __resetLoginStateForTests } from '../../client/services/b2b-login';
import { classifyCruiseError, backoffMs, MAX_RETRY_ATTEMPTS } from '../../client/services/b2b/retry-policy';

function makeWcFailingNav(error: Error): EngineWc {
  return {
    getURL: () => 'about:blank',
    isDestroyed: () => false,
    async loadURL() { throw error; },
    async executeJavaScript() { return null; },
  };
}

async function waitIdle(timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (engine.state !== 'idle' && Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 30));
  }
}

async function waitUntil(cond: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (!cond() && Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 30));
  }
  return cond();
}

let events: Array<{ phase: string; level: string; message: string }>;

beforeEach(() => {
  const db = getDb();
  db.exec('DELETE FROM b2b_sites; DELETE FROM b2b_meta; DELETE FROM b2b_companies; DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests; DELETE FROM b2b_cruise_checkpoints; DELETE FROM b2b_icp;');
  void b2bIcpReplace({
    id: 'icp_r4', industry: '机械制造', productLine: '精密加工设备',
    keywords: ['精密加工'], regions: ['广东'], sizeHint: '', rawInput: '', createdAt: new Date().toISOString(),
  } as never);
  __resetLoginStateForTests();
  __resetThrottleForTests();
  events = [];
  setCruiseEventSender((ev) => events.push(ev as { phase: string; level: string; message: string }));
  engine.wcProvider = () => null;
  engine.__resetForTests();
});

afterEach(async () => {
  try { engine.stop(); } catch { /* idle */ }
  await waitIdle(500);
});

const CFG = { perSitePages: 1, allowSearchFill: false, aiSummaryMode: 'off', globalMinutes: 30, perSiteMinutes: 30, detailsPerKeyword: 3 };

function mkSite(host: string): { id: string; name: string; homepage: string; type: 'media'; loginPolicy: 'none'; publicPaths: string[]; enabled: boolean; createdAt: string } {
  return {
    id: '', name: host, homepage: `https://${host}/`, type: 'media',
    loginPolicy: 'none', publicPaths: [], enabled: true, createdAt: new Date().toISOString(),
  };
}

describe('错误分类器（T-F4-004，ADR-0013）', () => {
  it('retryable：网络超时 / 连接重置 / 临时 5xx', () => {
    expect(classifyCruiseError(new Error('ETIMEDOUT mock timeout'))).toBe('retryable');
    expect(classifyCruiseError(new Error('net::ERR_TIMED_OUT'))).toBe('retryable');
    expect(classifyCruiseError(new Error('request failed: ECONNRESET'))).toBe('retryable');
    expect(classifyCruiseError(new Error('connect ECONNREFUSED 127.0.0.1:443'))).toBe('retryable');
    expect(classifyCruiseError(new Error('server returned 502'))).toBe('retryable');
  });

  it('fatal：权限拒绝 / 参数非法 / 站点阻断', () => {
    expect(classifyCruiseError(new Error('permission denied to access property'))).toBe('fatal');
    expect(classifyCruiseError(new Error('Invalid argument: bad frame'))).toBe('fatal');
    expect(classifyCruiseError(new Error('TypeError: x is not a function'))).toBe('fatal');
    expect(classifyCruiseError(new Error('页面命中：安全验证 / 拖动滑块'))).toBe('fatal');
    expect(classifyCruiseError(new Error('redirected to /captcha verify page'))).toBe('fatal');
    expect(classifyCruiseError(new Error('HTTP 403 Forbidden'))).toBe('fatal');
  });

  it('skip：空页 / 死词 / 回环（引擎语义路径自行判定）', () => {
    expect(classifyCruiseError(new Error('no-results for keyword'))).toBe('skip');
    expect(classifyCruiseError(new Error('empty-page at detail'))).toBe('skip');
    expect(classifyCruiseError(new Error('loop-detected: url revisited'))).toBe('skip');
  });

  it('未知错误默认 retryable；指数退避 1s→2s→4s 封顶', () => {
    expect(classifyCruiseError('随便一个未知错误')).toBe('retryable');
    expect(classifyCruiseError(new Error(''))).toBe('retryable');
    expect(MAX_RETRY_ATTEMPTS).toBe(3);
    expect(backoffMs(0)).toBe(0);
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(2)).toBe(2000);
    expect(backoffMs(3)).toBe(4000);
    expect(backoffMs(4)).toBe(4000); // 封顶
  });
});

describe('引擎重试集成（T-F4-004，ADR-0013）', () => {
  it('retryable 错误：重试满 3 次仍败 → 检查点 attempts=3，跳站继续', async () => {
    const site = siteSave(mkSite('r1.test'));
    engine.wcProvider = () => makeWcFailingNav(new Error('ETIMEDOUT mock timeout'));
    await engine.start({ siteIds: [site.id], webContentsId: 1, config: CFG, __sleepMs: 0 });
    await waitIdle();

    const ckpts = b2bCkptListBySession(engine.status()?.id ?? '');
    const dp = ckpts.find((c) => c.stage === 'detail-page' && c.url === 'https://r1.test/');
    expect(dp?.status).toBe('failed');
    expect(dp?.attempts).toBe(3);
    expect(dp?.lastError).toContain('nav-retry');
    // 播报了跳站原因
    const warn = events.find((e) => e.message.includes('r1.test') && e.message.includes('页面加载异常'));
    expect(warn).toBeTruthy();
  });

  it('fatal 错误：不重试（attempts=1），直接跳站', async () => {
    const site = siteSave(mkSite('r2.test'));
    engine.wcProvider = () => makeWcFailingNav(new Error('Invalid argument: permission denied'));
    await engine.start({ siteIds: [site.id], webContentsId: 1, config: CFG, __sleepMs: 0 });
    await waitIdle();

    const ckpts = b2bCkptListBySession(engine.status()?.id ?? '');
    const dp = ckpts.find((c) => c.stage === 'detail-page' && c.url === 'https://r2.test/');
    expect(dp?.status).toBe('failed');
    expect(dp?.attempts).toBe(1);
    expect(dp?.lastError).toContain('nav-fatal');
  });

  it('连续 3 站导航失败 → 暂停 + 播报人工检查（而非烧完队列）', async () => {
    const sites = ['r3a.test', 'r3b.test', 'r3c.test'].map((h) => siteSave(mkSite(h)));
    engine.wcProvider = () => makeWcFailingNav(new Error('ETIMEDOUT mock timeout'));
    const started = engine.start({
      siteIds: sites.map((s) => s.id), webContentsId: 1, config: CFG, __sleepMs: 0,
    });

    // 引擎停在暂停态等待人工，轮询确认后 stop() 解锁
    const paused = await waitUntil(() => engine.status()?.status === 'paused');
    expect(paused).toBe(true);
    const alert = events.find((e) => e.message.includes('连续 3 站页面加载失败') && e.level === 'error');
    expect(alert).toBeTruthy();
    // 只烧了 3 站就停，队列没有继续空转
    expect(engine.status()?.stats?.pages ?? 0).toBe(0);

    // 用户 stop() 解锁 = 显式终止：会话状态收口为 stopped（暂停事实已由播报与检查点记录）
    engine.stop();
    await started;
    await waitIdle();

    // 三站各自的检查点都记满 3 次尝试
    const sessionId = engine.status()?.id ?? '';
    for (const site of sites) {
      const dp = b2bCkptListBySession(sessionId).find((c) => c.stage === 'detail-page' && c.url === site.homepage);
      expect(dp?.attempts).toBe(3);
    }
    const row = getDb().prepare(`SELECT status FROM b2b_browse_sessions WHERE id = ?`).get(sessionId) as { status: string } | undefined;
    expect(row?.status).toBe('stopped');
  });
});
