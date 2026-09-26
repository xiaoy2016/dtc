/**
 * WP-04 T-04-040..049：登录态分级与柔性路由单测。
 * 全部经 mock WebContents（executeJavaScript 注入探测结果），无需真机。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/mock-electron';
import { createMockWebContents, type MockWcScript } from './helpers/mock-webcontents';
import {
  detectLoginState,
  classifyLogin,
  routeOnLoginWall,
  reportWallHit,
  reportSiteOk,
  isInCooldown,
  cooldownRemainingMs,
  hasNextSite,
  siteKeyOf,
  __resetLoginStateForTests,
  type LoginSiteRef,
} from '../../electron/services/b2b-login';

const site = (over: Partial<LoginSiteRef> = {}): LoginSiteRef => ({
  id: 'site_douyin',
  name: '抖音',
  homepage: 'https://www.douyin.com/',
  loginPolicy: 'optional',
  publicPaths: [{ url: 'https://www.douyin.com/search/关键词?type=video', note: '搜索' }],
  ...over,
});

const probeOf = (probe: Record<string, unknown>): MockWcScript => ({
  jsMatches: [{ includes: 'location.href', value: probe }],
});

beforeEach(() => __resetLoginStateForTests());

describe('siteKeyOf（多级后缀/跨子域，T-04-007 前置）', () => {
  it('gov.cn 三段正确；1688 跨子域归一', () => {
    expect(siteKeyOf('https://www.ccgp.gov.cn/search/cr/')).toBe('ccgp.gov.cn');
    expect(siteKeyOf('https://s.1688.com/selloffer')).toBe('1688.com');
    expect(siteKeyOf('https://www.qcc.com/')).toBe('qcc.com');
  });
});

describe('分类判定（双判据规则，T-04-006/047/048）', () => {
  it('免登站快路径：不执行探测直接 logged-in', async () => {
    const wc = createMockWebContents({}); // 无脚本匹配 → 若被探测会返回 null → unknown
    const r = await detectLoginState(wc, site({ homepage: 'https://www.baidu.com/', loginPolicy: 'none', id: 'site_baidu', publicPaths: [] }));
    expect(r.state).toBe('logged-in');
    expect(r.evidence).toContain('loginPolicy=none');
  });

  it('URL+文案 双命中 → logged-out', async () => {
    const wc = createMockWebContents(probeOf({
      url: 'https://passport.douyin.com/login?service=xx',
      text: '扫码登录 抖音，记录美好生活',
      hasModal: true,
    }));
    expect((await detectLoginState(wc, site())).state).toBe('logged-out');
  });

  it('仅文案 1 类命中 → unknown（按可看处理，不误伤）', async () => {
    // 抖音搜索结果页常带「登录抖音，查看更多」引导文案——正常浏览页不能误判
    const wc = createMockWebContents(probeOf({
      url: 'https://www.douyin.com/search/机械?type=video',
      text: '登录抖音，查看更多搜索结果 视频卡片内容',
      hasModal: false,
    }));
    expect((await detectLoginState(wc, site())).state).toBe('unknown');
  });

  it('仅弹窗结构 1 类命中 → unknown', async () => {
    const wc = createMockWebContents(probeOf({
      url: 'https://www.douyin.com/',
      text: '正常页面内容',
      hasModal: true,
    }));
    expect((await detectLoginState(wc, site())).state).toBe('unknown');
  });

  it('文案+弹窗 双命中（URL 正常）→ logged-out', () => {
    const r = classifyLogin(site(), {
      url: 'https://www.douyin.com/feed',
      text: '请先登录后继续浏览',
      hasModal: true,
    });
    expect(r.state).toBe('logged-out');
    expect(r.evidence).toContain('text');
    expect(r.evidence).toContain('modal');
  });

  it('零命中 → logged-in', async () => {
    const wc = createMockWebContents(probeOf({
      url: 'https://www.douyin.com/search/x',
      text: '走进这家做了20年精密加工的机械厂',
      hasModal: false,
    }));
    expect((await detectLoginState(wc, site())).state).toBe('logged-in');
  });

  it('T-04-048 误报回归：天眼查公开页含「登录后查看更多」不误判', () => {
    const tyc = site({ id: 'site_tianyancha', name: '天眼查', homepage: 'https://www.tianyancha.com/' });
    const r = classifyLogin(tyc, {
      url: 'https://www.tianyancha.com/company/abc',
      text: 'XXX公司信息 登录后查看更多企业信息',
      hasModal: false,
    });
    expect(r.state).not.toBe('logged-out');
  });

  it('探测失败 → unknown（不阻断浏览）', async () => {
    const wc = createMockWebContents({}); // 无匹配 → executeJavaScript 返回 null
    expect((await detectLoginState(wc, site())).state).toBe('unknown');
  });
});

describe('缓存（T-04-020/045）', () => {
  it('同 URL 30s 内复用（evidence 带 cached 标记）', async () => {
    const wc = createMockWebContents(probeOf({
      url: 'https://passport.douyin.com/login',
      text: '扫码登录',
      hasModal: false,
    }));
    const r1 = await detectLoginState(wc, site());
    const r2 = await detectLoginState(wc, site());
    expect(r1.state).toBe('logged-out');
    expect(r2.evidence).toContain('cached');
  });
});

describe('柔性路由（T-04-041..044）', () => {
  it('墙 + 有未试公共页 → publicPaths（最多 2 个）', () => {
    const s = site({
      publicPaths: [
        { url: 'https://www.douyin.com/search/a?type=video' },
        { url: 'https://www.douyin.com/hot' },
        { url: 'https://www.douyin.com/third' },
      ],
    });
    const d = routeOnLoginWall(s, {});
    expect(d.kind).toBe('publicPaths');
    if (d.kind === 'publicPaths') expect(d.urls).toHaveLength(2);
  });

  it('公共页已试完 → nextSite', () => {
    const d = routeOnLoginWall(site(), { triedUrls: new Set(['https://www.douyin.com/search/关键词?type=video']) });
    expect(d.kind).toBe('nextSite');
  });

  it('跨站公共页被过滤 → nextSite', () => {
    const d = routeOnLoginWall(site({ publicPaths: [{ url: 'https://evil.com/path' }] }), {});
    expect(d.kind).toBe('nextSite');
  });

  it('冷却中的站 → nextSite（附冷却原因）', () => {
    for (let i = 0; i < 3; i++) reportWallHit(site().id);
    const d = routeOnLoginWall(site(), {});
    expect(d.kind).toBe('nextSite');
    expect(d.reason).toContain('site-cooldown');
  });

  it('hasNextSite：跳过冷却站', () => {
    const rest = [site({ id: 'a' }), site({ id: 'b', homepage: 'https://www.qcc.com/', loginPolicy: 'required', publicPaths: [] })];
    for (let i = 0; i < 3; i++) reportWallHit('a');
    expect(hasNextSite(rest)).toBe(true);
    for (let i = 0; i < 3; i++) reportWallHit('b');
    expect(hasNextSite(rest)).toBe(false);
  });
});

describe('冷却（T-04-035..037/046）', () => {
  it('10 分钟内 3 次墙 → 冷却 30 分钟；成功浏览重置', () => {
    const id = 'site_x';
    expect(reportWallHit(id).cooled).toBe(false);
    expect(reportWallHit(id).cooled).toBe(false);
    const third = reportWallHit(id);
    expect(third.cooled).toBe(true);
    expect(cooldownRemainingMs(id)).toBeGreaterThan(0);
    reportSiteOk(id);
    expect(isInCooldown(id)).toBe(false);
    // 冷却过期后自动解除
    reportWallHit(id); reportWallHit(id); reportWallHit(id, Date.now());
    const until = cooldownRemainingMs(id);
    expect(until).toBeGreaterThan(29 * 60_000);
  });

  it('墙事件窗口：10 分钟前的旧事件不计入', () => {
    const id = 'site_y';
    reportWallHit(id, Date.now() - 11 * 60_000);
    reportWallHit(id, Date.now() - 11 * 60_000);
    expect(reportWallHit(id).cooled).toBe(false);
  });
});
