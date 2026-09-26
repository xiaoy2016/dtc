/**
 * WP-03 T-03-049..062：浏览日志/会话/摘要单测。
 * 覆盖：CRUD roundtrip、分页过滤、留存清理边界、会话生命周期、
 *       digest 写读与 URL hash、脱敏、节流、统计、反馈、详情关联、批量写入 bench。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { getDb } from '../../electron/services/sqlite';
import {
  logSessionStart,
  logSessionEnd,
  getSession,
  listSessions,
  logSiteEnter,
  logPageLoaded,
  logBrowsed,
  logLoginWall,
  logRerouted,
  logSummarized,
  queryLogs,
  getLogDetail,
  purgeOldLogs,
  logStats,
  setLogFeedback,
  saveDigest,
  getDigest,
  attachSummary,
  urlHash,
  maskSensitive,
  __resetThrottleForTests,
} from '../../electron/services/browse-logger';

const SID = 'ses_test1';
const day = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 864e5).toISOString();

beforeEach(() => {
  getDb().exec(
    'DELETE FROM b2b_browse_logs; DELETE FROM b2b_browse_sessions; DELETE FROM b2b_page_digests;'
  );
  __resetThrottleForTests(); // 节流 Map 为模块级状态，跨用例必须重置
});

describe('会话生命周期（T-03-052/057）', () => {
  it('创建→暂停→结束 状态流转（paused 不写 ended_at）', () => {
    const s = logSessionStart({ id: SID, budgets: { globalMinutes: 30 }, siteQueue: ['a', 'b'] })!;
    expect(s.status).toBe('running');
    expect(getSession(SID)!.siteQueue).toEqual(['a', 'b']);
    logSessionEnd(SID, 'paused');
    expect(getSession(SID)!.status).toBe('paused');
    expect(getSession(SID)!.endedAt).toBeUndefined();
    logSessionEnd(SID, 'finished');
    expect(getSession(SID)!.status).toBe('finished');
    expect(getSession(SID)!.endedAt).toBeTruthy();
  });

  it('会话开始/结束各写一条日志', () => {
    logSessionStart({ id: SID, budgets: {}, siteQueue: [] });
    logSessionEnd(SID, 'finished', { pages: 3 });
    const { items } = queryLogs({ sessionId: SID });
    expect(items.map((i) => i.action).sort()).toEqual(['session-end', 'session-start']);
  });

  it('listSessions 时间倒序', () => {
    logSessionStart({ id: 's_old', budgets: {}, siteQueue: [] });
    logSessionStart({ id: 's_new', budgets: {}, siteQueue: [] });
    expect(listSessions(2)[0].id).toBe('s_new');
  });
});

describe('日志写入点（T-03-017..026）', () => {
  it('site-enter / page-loaded / browsed / login-wall / rerouted 全落库', () => {
    logSiteEnter(SID, 'site_a', 'https://a.com/', '测试进入');
    const logId = logPageLoaded(SID, 'site_a', 'https://a.com/list', '列表页', 'https://a.com/');
    expect(logId).toBeTruthy();
    logBrowsed(SID, 'site_a', 'https://a.com/list', 8200, 0.6, logId!);
    logLoginWall(SID, 'site_b', 'https://b.com/vip', 'logged-out', 'reroute:publicPaths');
    logRerouted(SID, 'site_b', 'https://b.com/vip', 'https://b.com/public', 'wall→公共页');
    const { items, total } = queryLogs({ sessionId: SID });
    // browsed(logId) 是对 page-loaded 行的指标补写，不产生独立行 → 4 条
    expect(total).toBe(4);
    const browsed = items.find((i) => i.action === 'page-loaded')!;
    expect(browsed.dwellMs).toBe(8200);
    expect(browsed.scrollDepth).toBeCloseTo(0.6);
    expect(items.find((i) => i.action === 'login-wall')!.loginState).toBe('logged-out');
    expect(items.find((i) => i.action === 'rerouted')!.referrerUrl).toBe('https://b.com/vip');
  });

  it('节流：同 session 同 URL 5s 内重复 page-loaded 去重（T-03-046）', () => {
    const first = logPageLoaded(SID, 'site_a', 'https://a.com/x', 't');
    const second = logPageLoaded(SID, 'site_a', 'https://a.com/x', 't');
    expect(first).toBeTruthy();
    expect(second).toBeNull();
  });

  it('browsed 无 logId 时落独立 browsed 行', () => {
    logBrowsed(SID, 'site_a', 'https://a.com/y', 5000, 0.3);
    const { items } = queryLogs({ sessionId: SID, action: 'browsed' });
    expect(items).toHaveLength(1);
    expect(items[0].dwellMs).toBe(5000);
  });
});

describe('过滤与分页（T-03-050/051）', () => {
  it('siteId / action / 日期组合过滤', () => {
    logPageLoaded(SID, 'site_a', 'https://a.com/1', 'x');
    logPageLoaded(SID, 'site_b', 'https://b.com/1', 'y');
    expect(queryLogs({ siteId: 'site_a' }).total).toBe(1);
    expect(queryLogs({ action: 'page-loaded' }).total).toBe(2);
    expect(queryLogs({ dateFrom: day(-1) }).total).toBe(2); // 昨天起 → 两条都在
    expect(queryLogs({ dateFrom: day(1) }).total).toBe(0);  // 明天起 → 0
    expect(queryLogs({ dateTo: day(1) }).total).toBe(2);    // 到明天 → 两条都在
    expect(queryLogs({ dateTo: day(-1) }).total).toBe(0);   // 到昨天 → 0
  });

  it('分页 limit/offset', () => {
    for (let i = 0; i < 7; i++) logPageLoaded(SID, 'site_a', `https://a.com/p${i}`, `t${i}`);
    const page1 = queryLogs({ limit: 3, offset: 0 });
    const page2 = queryLogs({ limit: 3, offset: 3 });
    expect(page1.total).toBe(7);
    expect(page1.items).toHaveLength(3);
    expect(page2.items).toHaveLength(3);
    expect(page1.items[0].id).not.toBe(page2.items[0].id);
  });
});

describe('留存清理（T-03-040 边界）', () => {
  function insertRaw(id: string, visitedAt: string) {
    getDb()
      .prepare(
        `INSERT INTO b2b_browse_logs (id, session_id, site_id, url, title, visited_at, action)
         VALUES (?, ?, '', 'https://x/', '', ?, 'page-loaded')`
      )
      .run(id, SID, visitedAt);
  }

  it('只清理早于 N 天的日志；非法参数防御', () => {
    insertRaw('old', day(-40));
    insertRaw('edge', day(-29));
    insertRaw('new', day(0));
    expect(purgeOldLogs(30)).toBe(1);
    expect(queryLogs({}).total).toBe(2);
    expect(purgeOldLogs(0.5)).toBe(0);
  });
});

describe('摘要 digest（T-03-054/059）', () => {
  it('写读 roundtrip + URL hash 忽略 fragment', () => {
    const id = saveDigest({
      url: 'https://a.com/list?x=1',
      title: '列表页',
      headings: ['机械制造'],
      blocks: ['东莞市华信五金制品有限公司承接精密加工订单'],
      entities: { companies: ['东莞市华信五金制品有限公司'], regions: [], dates: [], amounts: [] },
      keywordsHit: ['精密加工'],
      relevancePre: 72,
    });
    const d = getDigest(id)!;
    expect(d.title).toBe('列表页');
    expect(d.blocks[0]).toContain('华信五金');
    expect(d.keywordsHit).toEqual(['精密加工']);
    expect(d.relevancePre).toBe(72);
    expect(urlHash('https://a.com/list?x=1#frag')).toBe(urlHash('https://a.com/list?x=1'));
  });

  it('AI 摘要挂载（WP-06 接口预验）', () => {
    const id = saveDigest({ url: 'https://a.com/1', title: 't' });
    attachSummary(id, {
      summaryId: 'sm1', saw: '页面主体', found: [], summary: '对 ICP 有价值',
      relevance: 'relevant', relevanceScore: 80, confidence: 0.9, promptVer: 'v1', createdAt: day(0),
    });
    expect(getDigest(id)!.summary!.summaryId).toBe('sm1');
  });
});

describe('脱敏（T-03-034/035）', () => {
  it('手机号/邮箱/身份证打码', () => {
    const out = maskSensitive('联系 13812345678 或 sales@example.com，证号 110101199001011234');
    expect(out).not.toContain('13812345678');
    expect(out).toContain('138****5678');
    expect(out).not.toContain('sales@example.com');
    expect(out).not.toContain('110101199001011234');
    expect(out).toContain('example.com');
  });

  it('关闭脱敏原样返回', () => {
    expect(maskSensitive('13812345678', false)).toBe('13812345678');
  });

  it('写入路径默认脱敏（title/url）', () => {
    logPageLoaded(SID, 'site_a', 'https://a.com/u?phone=13812345678', '客户 13998887777');
    const { items } = queryLogs({ sessionId: SID });
    expect(items[0].title).toContain('139****7777');
    expect(items[0].url).toContain('138****5678');
  });
});

describe('统计与反馈（T-03-053/079）', () => {
  it('action 分布统计', () => {
    logSiteEnter(SID, 'site_a', 'https://a.com/');
    logPageLoaded(SID, 'site_a', 'https://a.com/1', 't');
    logPageLoaded(SID, 'site_a', 'https://a.com/2', 't');
    const stats = logStats();
    expect(stats.actionCounts['page-loaded']).toBe(2);
    expect(stats.actionCounts['site-enter']).toBe(1);
    expect(stats.total).toBe(3);
  });

  it('反馈 up/down/清除 写入', () => {
    const id = logPageLoaded(SID, 'site_a', 'https://a.com/f', 't')!;
    setLogFeedback(id, 'down');
    expect(queryLogs({ sessionId: SID }).items[0].feedback).toBe('down');
    setLogFeedback(id, null);
    // 行映射把 NULL 归一为 undefined（契约 feedback?: 可选）
    expect(queryLogs({ sessionId: SID }).items[0].feedback).toBeUndefined();
  });
});

describe('详情关联（T-03-054）', () => {
  it('log→digest 关联查询；不存在返回 null', () => {
    expect(getLogDetail('nonexistent')).toBeNull();
    const digestId = saveDigest({ url: 'https://a.com/d', title: '详情页' });
    logSummarized(SID, 'site_a', 'https://a.com/d', digestId, 'relevant', 80);
    const logId = queryLogs({ sessionId: SID }).items[0].id;
    const got = getLogDetail(logId)!;
    expect(got.digest!.id).toBe(digestId);
  });
});

describe('性能（T-03-055 bench）', () => {
  it('500 条写入 ≤2s', () => {
    const start = Date.now();
    for (let i = 0; i < 500; i++) logPageLoaded('ses_bench', 'site_b', `https://b.com/${i}`, `t${i}`);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
