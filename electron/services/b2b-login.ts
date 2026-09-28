/**
 * V3 登录态分级与柔性路由（WP-04）。
 *
 * 哲学（R3）：登录墙是**路由事件**不是错误——
 *   有登录态 → 继续看；没有 → 试该站免登录公共页 → 换下一站 → 全墙才优雅收尾。
 *   unknown（判据不足）按可看处理，绝不误伤正常页面。
 *
 * 判定规则（T-04-006）：URL / 文案 / 弹窗结构 三类判据，**≥2 类同时命中**才判
 * logged-out；仅 1 类命中 → unknown（防"结果页含登录字样"误报，T-04-047/048）。
 * 免登站（loginPolicy='none'）直接 logged-in，不跑判据。
 */

export type LoginState = 'logged-in' | 'logged-out' | 'unknown' | 'cooldown';

export interface LoginDetection {
  state: LoginState;
  /** 命中的判据（写入浏览日志，可审计） */
  evidence: string[];
  checkedAt: string;
}

/** 探测所需的站点信息（B2bSite 的最小子集） */
export interface LoginSiteRef {
  id: string;
  name: string;
  homepage: string;
  loginPolicy: 'none' | 'optional' | 'required';
  publicPaths: Array<{ url: string; note?: string }>;
}

/* ---------- 站点 key（T-04-007 注册表键） ---------- */

/** 多级后缀：registrableDomain 不能只看最后两段（ccgp.gov.cn → 'gov.cn' 错误） */
const MULTI_SUFFIXES = ['gov.cn', 'com.cn', 'net.cn', 'org.cn', 'ac.cn'];

export function siteKeyOf(urlOrHost: string): string {
  try {
    const host = new URL(urlOrHost).hostname.replace(/^www\./, '');
    const parts = host.split('.').filter(Boolean);
    const tail = parts.slice(-2).join('.');
    if (MULTI_SUFFIXES.includes(tail) && parts.length >= 3) return parts.slice(-3).join('.');
    return tail;
  } catch {
    return urlOrHost.replace(/^https?:\/\//, '').split('/')[0] || 'unknown';
  }
}

/* ---------- 分站判据表（T-04-003/004/005/008..018） ---------- */

/** URL 判据：页面被重定向到登录/护照域 */
const URL_WALL: Record<string, RegExp | undefined> = {
  'douyin.com': /passport\.douyin\.com|douyin\.com\/passport|\/login\??/i,
  'kuaishou.com': /passport\.kuaishou\.com|account\.kuaishou\.com|\/login/i,
  'zhipin.com': /zhipin\.com\/login|\/web\/common\/security-check/i,
  'qcc.com': /qcc\.com\/(login|user\/login)/i,
  'tianyancha.com': /tianyancha\.com\/login/i,
  'aiqicha.baidu.com': /aiqicha\.baidu\.com\/(user|login)/i,
  '1688.com': /login\.1688\.com|member\.1688\.com\/login/i,
};

/** 文案判据：登录页典型文案（6000 字符扫描，修 N10 的 2000 截断） */
const TEXT_WALL: Record<string, RegExp | undefined> = {
  'douyin.com': /(扫码登录|登录抖音|请先登录|微信扫码登录|QQ扫码登录)/,
  'kuaishou.com': /(扫码登录|登录快手|请先登录|微信扫码登录)/,
  'zhipin.com': /(扫码登录|请登录后操作|登录后查看更多职位|微信扫码登录)/,
  'qcc.com': /(扫码登录|请登录后查看|登录后查看更多企业)/,
  'tianyancha.com': /(扫码登录|请登录后查看|登录后查看更多)/,
  'aiqicha.baidu.com': /(扫码登录|请登录后查看|登录后查看更多)/,
  '1688.com': /(扫码登录|请先登录|会员登录后)/,
};

/** 免登站不设判据（登录墙概念不存在） */
const NO_WALL_SITES = new Set(['baidu.com', 'bing.com', 'ccgp.gov.cn', 'cebpubservice.com']);

/** 通用兜底判据（T-04-007 补：注册表未收录的自定义站点走通用特征） */
const GENERIC_URL_WALL = /passport\.|\/login(\?|\/|$)|\/signin|sso\.|account\..*login/i;
const GENERIC_TEXT_WALL = /(扫码登录|请先登录|登录后查看|请登录后操作|微信扫码登录|QQ扫码登录)/;

/** 弹窗结构判据：通用登录浮层特征（T-04-005） */
const MODAL_SELECTOR =
  '[data-e2e*="login"], [class*="login-modal"], [class*="loginPanel"], [class*="passport-container"], [class*="login-dialog"]';

/** 页面探测脚本（一次 executeJavaScript 取回三类判据原料） */
export const LOGIN_PROBE_SCRIPT = `(() => ({
  url: location.href,
  text: ((document.body && document.body.innerText) || '').slice(0, 6000),
  hasModal: Boolean(document.querySelector('${MODAL_SELECTOR}')),
}))()`;

export interface LoginProbe {
  url?: string;
  text?: string;
  hasModal?: boolean;
}

/** wc 最小子集（便于 mock 测试） */
export interface ProbeWebContents {
  executeJavaScript(code: string): Promise<unknown>;
}

/* ---------- 缓存（T-04-020） ---------- */

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { state: LoginState; evidence: string[]; at: number }>();

/** 测试专用：清空缓存与冷却 */
export function __resetLoginStateForTests(): void {
  cache.clear();
  wallEvents.clear();
  cooldowns.clear();
}

/* ---------- 冷却（T-04-035..037） ---------- */

const WALL_WINDOW_MS = 10 * 60_000;   // 10 分钟窗口
const WALL_THRESHOLD = 3;             // 窗口内 3 次墙
const COOLDOWN_MS = 30 * 60_000;      // 冷却 30 分钟

const wallEvents = new Map<string, number[]>();
const cooldowns = new Map<string, number>();

export function isInCooldown(siteId: string, now = Date.now()): boolean {
  const until = cooldowns.get(siteId);
  if (until === undefined) return false;
  if (now >= until) { cooldowns.delete(siteId); return false; }
  return true;
}

export function cooldownRemainingMs(siteId: string, now = Date.now()): number {
  const until = cooldowns.get(siteId);
  return until === undefined ? 0 : Math.max(0, until - now);
}

/** 登录墙/风控命中上报：窗口内达标则进入冷却。返回是否触发冷却 */
export function reportWallHit(siteId: string, now = Date.now()): { cooled: boolean; cooldownUntil?: number } {
  const arr = (wallEvents.get(siteId) ?? []).filter((t) => now - t < WALL_WINDOW_MS);
  arr.push(now);
  wallEvents.set(siteId, arr);
  if (arr.length >= WALL_THRESHOLD) {
    const until = now + COOLDOWN_MS;
    cooldowns.set(siteId, until);
    wallEvents.set(siteId, []);
    return { cooled: true, cooldownUntil: until };
  }
  return { cooled: false };
}

export function reportSiteOk(siteId: string): void {
  wallEvents.delete(siteId);
  cooldowns.delete(siteId);
}

/* ---------- 分类（纯函数，T-04-006 双判据规则） ---------- */

export function classifyLogin(
  site: LoginSiteRef,
  probe: LoginProbe,
  now = Date.now()
): LoginDetection {
  const evidence: string[] = [];
  const checkedAt = new Date(now).toISOString();

  // 免登站：登录墙概念不存在
  if (site.loginPolicy === 'none' || NO_WALL_SITES.has(siteKeyOf(site.homepage))) {
    return { state: 'logged-in', evidence: ['loginPolicy=none'], checkedAt };
  }

  const key = siteKeyOf(site.homepage);
  const url = probe.url ?? '';
  const text = probe.text ?? '';

  let hits = 0;
  const urlRe = URL_WALL[key] ?? GENERIC_URL_WALL;
  if (urlRe.test(url)) { hits += 1; evidence.push('url'); }
  const textRe = TEXT_WALL[key] ?? GENERIC_TEXT_WALL;
  if (textRe.test(text)) { hits += 1; evidence.push('text'); }
  if (probe.hasModal) { hits += 1; evidence.push('modal'); }

  // 双判据规则：≥2 类才判未登录；1 类 → unknown；0 类 → logged-in
  if (hits >= 2) return { state: 'logged-out', evidence, checkedAt };
  if (hits === 1) return { state: 'unknown', evidence, checkedAt };
  return { state: 'logged-in', evidence: ['no-wall-signals'], checkedAt };
}

/* ---------- 探测入口（T-04-002/027） ---------- */

export async function detectLoginState(wc: ProbeWebContents, site: LoginSiteRef): Promise<LoginDetection> {
  // 免登站快路径（不执行脚本）
  if (site.loginPolicy === 'none' || NO_WALL_SITES.has(siteKeyOf(site.homepage))) {
    return { state: 'logged-in', evidence: ['loginPolicy=none'], checkedAt: new Date().toISOString() };
  }
  // 缓存按当前 URL（探测前先取 URL 不可靠，统一以脚本回传 url 为键）
  const probe = (await wc.executeJavaScript(LOGIN_PROBE_SCRIPT).catch(() => null)) as LoginProbe | null;
  if (!probe) {
    return { state: 'unknown', evidence: ['probe-failed'], checkedAt: new Date().toISOString() };
  }
  const key = `${site.id}::${(probe.url || '').split('#')[0]}`;
  const cached = cache.get(key);
  const now = Date.now();
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return { state: cached.state, evidence: [...cached.evidence, 'cached'], checkedAt: new Date(cached.at).toISOString() };
  }
  const result = classifyLogin(site, probe, now);
  cache.set(key, { state: result.state, evidence: result.evidence, at: now });
  return result;
}

/* ---------- 柔性路由（T-04-021..024） ---------- */

export type RerouteDecision =
  | { kind: 'continue'; reason: string }
  | { kind: 'publicPaths'; urls: string[]; reason: string }
  | { kind: 'nextSite'; reason: string }
  | { kind: 'finish'; reason: string };

/** 同域过滤（公共页只允许同站） */
function sameSite(homepage: string, url: string): boolean {
  try {
    return siteKeyOf(homepage) === siteKeyOf(url);
  } catch {
    return false;
  }
}

/**
 * 登录墙路由（R3 核心）：
 *   1. 站点在冷却 → 跳下一站；
 *   2. 有未试过的免登录公共页 → 试公共页（每站最多 2 个，T-04-022）；
 *   3. 否则 → 换下一站（由引擎决定队列，此处只表达意图）。
 * strict 策略（V2 兼容，WP-12 设置）由调用方在 state='logged-out' 时直接抛错实现。
 */
export function routeOnLoginWall(
  site: LoginSiteRef,
  opts: { triedUrls?: Set<string>; state?: LoginState } = {}
): RerouteDecision {
  const tried = opts.triedUrls ?? new Set<string>();
  if (isInCooldown(site.id)) {
    return { kind: 'nextSite', reason: `site-cooldown(${Math.round(cooldownRemainingMs(site.id) / 60000)}min)` };
  }
  // required 站：登录后才有浏览价值——未登录直接换下一站（用户决策 2026-09-28：不试公共页不硬闯）
  if (site.loginPolicy === 'required') {
    return { kind: 'nextSite', reason: 'required-not-logged-in' };
  }
  const candidates = (site.publicPaths || [])
    .map((p) => p.url)
    .filter((u) => sameSite(site.homepage, u) && !tried.has(u))
    .slice(0, 2);
  if (candidates.length > 0) {
    return { kind: 'publicPaths', urls: candidates, reason: 'wall→try-public-paths' };
  }
  return { kind: 'nextSite', reason: 'wall→no-public-paths' };
}

/** 全墙判定辅助：队列里是否还有未冷却的可换站（引擎传剩余站点引用） */
export function hasNextSite(rest: LoginSiteRef[]): boolean {
  return rest.some((s) => !isInCooldown(s.id));
}

/** 登录墙事件文案（T-04-026/059） */
export function wallEventMessage(site: LoginSiteRef, decision: RerouteDecision): string {
  switch (decision.kind) {
    case 'publicPaths':
      return `「${site.name}」未登录，自动改看该站免登录页面`;
    case 'nextSite':
      return `「${site.name}」未登录且无可用公共页，已跳到下一个站点`;
    case 'finish':
      return `「${site.name}」未登录，且站点池均已不可看，本次浏览到此结束`;
    default:
      return `「${site.name}」登录态正常，继续浏览`;
  }
}
