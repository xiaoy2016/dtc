/**
 * B端企业获客流水线 · ④ 自动巡航（AI 驱动）：确认页原地启动 → 滚动+AI 线索分析 → AI 挑页整站巡航。
 * 含人工确认页定位、登录态探测、拟人滚动/鼠标轨迹、AI 终局整理（唯一 AI 调用点）。
 */

import { webContents, type WebContents } from 'electron';
import { classifyLogin, LOGIN_PROBE_SCRIPT, type LoginSiteRef, type LoginProbe } from '../b2b-login';
import { summarizePage, summarizeBatch, summarizeSessionOverview } from './ai-summarizer';
import { chat } from '../llm';
import { BOUNDARY_RULE, untrustedBlock, maskPII, redactLog } from '../../shared/untrusted';
import { validateAiOutput, EMPTY_STATS, type LeadEntryOut, type ValidateStats } from '../../shared/ai-output';
import { secureRead } from '../secure-store';
import { SECURE_KEY } from '../../shared/secure-keys';
import {
  b2bIcpGet,
  b2bSourceList,
  b2bCompanyUpsertBatch,
  type B2bIcpRow,
  type B2bSourceRow,
} from '../sqlite';
import type {
  B2bCollectSummary,
  B2bCruiseAiConfig,
  B2bCruiseInput,
  B2bSourceType,
  ChatMessage,
  PageDigest,
} from '../../shared/contract';
import { GUEST_TEXT_SCRIPT_V2, GUEST_LINKS_SCRIPT_V2 } from './guest-scripts';
import { buildPageDigest } from './reader/digest-builder';
import { addDigestToPool } from './reader/pool';
import { buildExtractScript, buildCompanyRows, type B2bCollectProgress } from './collect';
import {
  sleep,
  loadUrlWithTimeout,
  COMPANY_LIKE,
  type RawEntry,
  isCollecting,
  setCollecting,
} from './shared';

/** 巡航中止标记（b2b:cruiseStop 置位，轮次/页面边界即时生效） */
let cruiseAbort = false;

export function b2bCruiseStop(): boolean {
  cruiseAbort = true;
  return true;
}

/** 由 URL 推断数据源类型（巡航未带 sourceId 时的兜底） */
export function guessSourceType(url: string): B2bSourceType {
  const u = url.toLowerCase();
  if (/ccgp|cebpub|zhaobiao|chinabidding|bidcenter|\bbid/.test(u)) return 'bid';
  if (/zhipin|liepin|51job|zhaopin|job/.test(u)) return 'recruit';
  if (/qcc|tianyancha|gsxt|qixin/.test(u)) return 'gongshang';
  return 'media';
}

/**
 * 定位人工确认的 webview：优先按渲染层传来的 webContentsId 精确匹配，
 * 失败按 URL 兜底。巡航直接驱动这个页面原地执行——不重载、不换现场。
 */
function findGuestWebContents(id: number | undefined, url: string): WebContents | null {
  if (id) {
    try {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed() && wc.getType() === 'webview') return wc;
    } catch { /* id 失效走 URL 兜底 */ }
  }
  return (
    webContents.getAllWebContents().find(
      (wc) => wc.getType() === 'webview' && !wc.isDestroyed() && wc.getURL() === url
    ) ?? null
  );
}


/** P0-6 人类路径导航：优先点击页面内对应 <a> 元素，找不到才回退 loadURL。
 *  直接 loadURL 的导航指纹（navigation type/Referer/Origin）与人类点击差异极大，
 *  强反爬站点（抖音/快手/BOSS）会据此识别为机器行为。 */
async function humanNavigate(wc: WebContents, href: string): Promise<void> {
  const target = href.split('#')[0];
  const clicked = await wc.executeJavaScript(`(() => {
    const target = ${JSON.stringify(target)};
    const a = [...document.querySelectorAll('a[href]')].find((el) => {
      try {
        return new URL(el.getAttribute('href') || '', location.href).href.split('#')[0] === target;
      } catch (e) { return false; }
    });
    if (a) { try { a.click(); return true; } catch (e) {} }
    return false;
  })()`).catch(() => false);
  if (!clicked) {
    // 兜底：页面里没找到对应 a 标签（动态渲染未到/SPA 异步），才走 loadURL
    await loadUrlWithTimeout(wc, href, 25_000);
    return;
  }
  // 等导航完成：以 did-navigate 事件为信号，最长等 25s
  await new Promise<void>((resolve) => {
    let done = false;
    const onNav = () => {
      if (done) return;
      done = true;
      wc.off('did-navigate', onNav);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      wc.off('did-navigate', onNav);
      resolve();
    }, 25_000);
    wc.on('did-navigate', onNav);
  });
}

/** V3 登录态探测（T-04-028：assertLoggedIn 语义迁移——检测升级为双判据，硬停语义暂留）。
 *  检测经 b2b-login 的分站判据表：URL/文案/弹窗三类，≥2 类命中才判未登录（修 N10 误报），
 *  扫描范围 2000→6000 字符（修 N10 截断）。unknown（判据不足）不拦截——V3 哲学。
 *  完整柔性路由（换公共页/换站）由自主巡航引擎（WP-08）落地；V2 入口保持硬停兼容。 */
async function assertLoggedIn(wc: WebContents, srcType: B2bSourceType): Promise<void> {
  let probe: LoginProbe | null = null;
  try {
    probe = (await wc.executeJavaScript(LOGIN_PROBE_SCRIPT).catch(() => null)) as LoginProbe | null;
  } catch {
    return; // 探测失败不阻断（V3：unknown 按可看处理）
  }
  if (!probe) return;
  const policy = srcType === 'bid' || srcType === 'b2b' ? 'none' : 'optional';
  const siteRef: LoginSiteRef = {
    id: `v2:${srcType}`,
    name: srcType,
    homepage: probe.url || 'https://unknown.invalid/',
    loginPolicy: policy,
    publicPaths: [],
  };
  const result = classifyLogin(siteRef, probe);
  if (result.state === 'logged-out') {
    throw new Error(
      `当前数据源未登录（命中判据：${result.evidence.join('+')}），请在浏览器列完成登录后再开巡航`
    );
  }
}

/** 拟人滚动：小步 + 偶尔回滚 + smooth 兜底（抖音 SPA 自定义滚动容器可能不响应 smooth，
 *  失败自动回退为多次小步 instant 累加）。绝不一次大跳到底——人类不会这样滚动。 */
const GUEST_SCROLL_SCRIPT = `(() => {
  const h = window.innerHeight;
  const step = Math.round(h * (0.18 + Math.random() * 0.22)); // 小步 18–40%
  const dir = Math.random() < 0.12 ? -1 : 1;                   // 12% 概率向上回滚
  try {
    window.scrollBy({ top: dir * step, behavior: 'smooth' });
  } catch (e) {
    // smooth 不支持（IE/部分 SPA 自定义容器）：回退多次小步累加
    const micro = Math.ceil(step / 4);
    for (let i = 0; i < 4; i++) window.scrollBy(0, dir * micro);
  }
  return true;
})()`;

// V2 文本/链接脚本升级为分块版（T-05-024/026）：headings/blocks/lists/comments + 滚动指标
// 常量移至 b2b/guest-scripts.ts（可独立单测），此处引用
void GUEST_LINKS_SCRIPT_V2;

/** 评论展开点击（media 来源专属）：抖音/快手评论区默认折叠，不展开根本取不到评论内容。
 *  只点含"展开/查看更多/更多评论"文案的元素——不点视频/关注/点赞/分享等敏感按钮。 */
const GUEST_EXPAND_COMMENTS = `(() => {
  let clicked = 0;
  const cands = [...document.querySelectorAll('button, span, div, a, [class*="more"], [class*="expand"]')];
  for (const el of cands) {
    const t = ((el.innerText || el.textContent || '') + '').trim();
    if (!t || t.length > 16) continue;
    if (!/^(展开|查看更多评论|更多评论|展开更多|加载更多|展开剩余|查看全部)$/.test(t)) continue;
    try { (el).click(); clicked++; } catch (e) {}
    if (clicked >= 5) break; // 单页最多展开 5 处，避免过度点击触发风控
  }
  return clicked;
})()`;

/** 收集同源链接候选：使用 GUEST_LINKS_SCRIPT_V2（guest-scripts.ts），此处不再保留旧版 */

interface PageLink { label: string; href: string }

/** 宽容的 JSON 抽取：容忍代码围栏/前后缀文本 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json|```/g, '').trim();
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* 继续宽松匹配 */ }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) {
    try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { /* 放弃 */ }
  }
  return null;
}

/** 单次 AI 调用（主进程注入 Key），失败返回 null（调用方回落 DOM 提取，不中断巡航） */
async function aiChatJson(cfg: {
  provider: B2bCruiseAiConfig['provider'];
  model: string;
  baseUrl?: string;
  apiKey: string;
}, messages: ChatMessage[]): Promise<Record<string, unknown> | null> {
  try {
    const res = await chat(
      {
        provider: cfg.provider,
        apiKey: cfg.apiKey,
        model: cfg.model,
        baseUrl: cfg.baseUrl,
        messages,
        temperature: 0.2,
        maxTokens: 2000,
      }
    );
    return extractJsonObject(res.text || '');
  } catch {
    return null;
  }
}

function icpBrief(icp: B2bIcpRow): string {
  return [
    `行业：${icp.industry || '—'}`,
    `产品线：${icp.productLine || '—'}`,
    `关键词：${(icp.keywords || []).join('、') || '—'}`,
    `目标区域：${(icp.regions || []).join('、') || '不限'}`,
    `规模：${icp.sizeHint || '—'}`,
  ].join('\n');
}

/** 线索提取 prompt（T-E10-002）：system 追加数据边界条款，摘要池（网页内容转述）
 *  以 untrustedBlock 包裹（ADR-0009）。导出供单测断言分层格式。 */
export function buildLeadExtractPrompt(icp: B2bIcpRow, digest: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是 B2B 获客线索分析引擎。输入是自主浏览时的网页内容摘要（全量记录、未按 ICP 预过滤，请按 ICP 相关性自行甄别，无关内容直接忽略）。请整理出「有用企业线索」：公司名必须具体（个人昵称/自媒体人名不是企业，isCompany=false 直接丢弃），evidence 摘自摘要原文。只输出一个 JSON 对象，格式：{"leads":[{"company":"公司名","evidence":"支撑线索的原文片段(≤80字)","region":"区域或空","url":"来源页或空","signal":"bid|recruit|finance|new|none","isCompany":true,"confidence":0.9}]}。没有线索输出 {"leads":[]}，不要输出任何其他文字。' + BOUNDARY_RULE,
    },
    {
      role: 'user',
      content: `ICP 画像：\n${icpBrief(icp)}\n\nICP 相关摘要（编号 | 来源页 | 内容）：\n${untrustedBlock('摘要转述', maskPII(digest)) || '（空）'}`,
    },
  ];
}

/**
 * AI 终局整理：ICP 相关摘要池 → 有用线索（结构化）。
 * 全程唯一的 AI 调用点；无 Key / 调用失败 leads 返回 null（调用方回落 DOM 选择器提取）。
 * 输出走统一白名单校验器（T-E10-003，ADR-0010）——替代原 `as AiLead[]` 裸断言：
 * 未知字段丢弃、越界枚举钳制、缺公司名条目丢弃，计数随 stats 返回供可观测。
 */
async function aiExtractLeads(
  aiCfg: { provider: B2bCruiseAiConfig['provider']; model: string; baseUrl?: string; apiKey: string },
  icp: B2bIcpRow,
  digest: string
): Promise<{ leads: LeadEntryOut[] | null; stats: ValidateStats }> {
  const messages = buildLeadExtractPrompt(icp, digest);
  const obj = await aiChatJson(aiCfg, messages);
  if (!obj) return { leads: null, stats: EMPTY_STATS };
  const r = validateAiOutput('leads', obj);
  return { leads: r.value, stats: r.stats };
}

/** 摘要池上限与送 AI 上限统一常量：避免"池能存 120 但只送前 50 进 AI"的不一致，
 *  导致大轮次巡航后半段摘要被静默丢弃。 */
const AI_DIGEST_MAX = 200;

/**
 * 本地 ICP 实时匹配：把页面文本切成句/行，命中 ICP 关键词或企业主体特征的
 * 进入摘要池（去重）。
 * @deprecated V3 起被 reader 全量摘要取代（T-05-060）：collectSnippets 的 ICP 前置过滤
 * 与"池空则 AI 不跑"是 N2 根因。保留导出仅供基线单测（baseline-snippets.test.ts）对照。
 */
export function collectSnippets(
  pageText: string,
  pageUrl: string,
  keywords: string[],
  pool: Map<string, { url: string; text: string }>
): number {
  const lines = pageText
    .split(/[\n。！？!?；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8 && s.length <= 160);
  let added = 0;
  for (const line of lines) {
    const hitKeyword = keywords.some((k) => k && line.includes(k));
    const companyish = COMPANY_LIKE.test(line);
    if (!hitKeyword && !companyish) continue;
    const key = line.slice(0, 60);
    if (pool.has(key)) continue;
    pool.set(key, { url: pageUrl, text: line });
    added += 1;
    if (pool.size >= AI_DIGEST_MAX) break; // 摘要池上限 = 送 AI 上限，避免不一致丢料
  }
  return added;
}

/** 本地选页：按 ICP 关键词/业务词对链接锚文本打分，挑出下一批要看的页面（零 AI 成本） */
function pickNextLinks(
  candidates: PageLink[],
  visited: Set<string>,
  keywords: string[],
  limit: number
): string[] {
  return candidates
    .filter((l) => !visited.has(l.href.split('#')[0]))
    .map((l) => {
      let s = 0;
      if (keywords.some((k) => k && l.label.includes(k))) s += 3;
      if (COMPANY_LIKE.test(l.label)) s += 1;
      if (/(招聘|采购|招标|供应|招商|加盟|供应商|经销商|案例)/.test(l.label)) s += 1;
      return { href: l.href, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.href);
}

/** P1-2 鼠标轨迹注入：三次贝塞尔曲线 mousemove 序列，只移动不点击——
 *  让站点风控收到"真人在浏览"的信号（抖音/快手风控最强信号之一）。
 *  失败（API 不支持/页面销毁）返回 false，不阻断主流程。 */
async function injectMouseTrace(wc: WebContents): Promise<boolean> {
  try {
    const size = (await wc.executeJavaScript(
      '(() => ({ w: window.innerWidth, h: window.innerHeight }))()'
    )) as { w?: number; h?: number } | null;
    if (!size || !size.w || !size.h) return false;
    const w = size.w, h = size.h;
    // 起点：视口中下区域；终点：中部偏上（模拟人眼扫过评论/卡片）
    const startX = Math.round(w * (0.15 + Math.random() * 0.3));
    const startY = Math.round(h * (0.55 + Math.random() * 0.35));
    const endX = Math.round(w * (0.3 + Math.random() * 0.5));
    const endY = Math.round(h * (0.2 + Math.random() * 0.4));
    // 三次贝塞尔控制点（随机扰动，轨迹不重合）
    const cp1 = { x: (startX + endX) / 2 + (Math.random() - 0.5) * 200, y: (startY + endY) / 2 + (Math.random() - 0.5) * 200 };
    const cp2 = { x: (startX + endX) / 2 + (Math.random() - 0.5) * 300, y: (startY + endY) / 2 + (Math.random() - 0.5) * 300 };
    const steps = 12 + Math.floor(Math.random() * 8); // 12–20 个点
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * startX + 3 * mt * mt * t * cp1.x + 3 * mt * t * t * cp2.x + t * t * t * endX;
      const y = mt * mt * mt * startY + 3 * mt * mt * t * cp1.y + 3 * mt * t * t * cp2.y + t * t * t * endY;
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
      // 每点 40–90ms（总时长 0.5–1.8s，真手速）
      await sleep(40 + Math.floor(Math.random() * 50));
    }
    return true;
  } catch {
    return false;
  }
}

/** AI 线索 → RawEntry（共享转换：过滤 isCompany=false / 低置信 < 0.4） */
function aiLeadsToEntries(leads: LeadEntryOut[], fallbackUrl: string): RawEntry[] {
  const entries: RawEntry[] = [];
  for (const l of leads) {
    // 白名单校验已保证类型；isCompany=false（个人昵称/自媒体人名）与低置信丢弃
    const company = l.company.trim();
    if (!company) continue;
    if (!l.isCompany || l.confidence < 0.4) continue;
    entries.push({
      title: l.evidence.slice(0, 200) || company,
      url: l.url.startsWith('http') ? l.url : fallbackUrl,
      company,
      region: l.region,
    });
  }
  return entries;
}

/**
 * P1-1 人盯盘单步：对人工确认的当前页执行一次
 *   鼠标轨迹（P1-2）→ 文本快照 → 本地 ICP 匹配摘要 → DOM 兜底提取 → AI 终局整理 → 入库。
 * 不滚动、不翻页、不循环——用户看完当前页点「分析本页」，手动翻页后可再点。
 * 哲学：人扫页面、AI 提炼线索。摘要池按页独立（不跨步累积，避免重复 AI 整理）。
 */
export async function b2bCruiseHumanStep(
  input: B2bCruiseInput,
  onProgress?: (p: B2bCollectProgress) => void
): Promise<B2bCollectSummary> {
  if (isCollecting()) throw new Error('上一次分析还在进行中，请稍候');
  const url = (input.url || '').trim();
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    throw new Error('巡航目标必须是 http/https 页面（请先在「人工调整」步确认页面）');
  }
  setCollecting(true);

  try {
    const icp = b2bIcpGet();
    if (!icp) throw new Error('请先生成 ICP 画像（第 ① 步）');

    const matched = input.sourceId ? b2bSourceList().find((s) => s.id === input.sourceId) : undefined;
    const src: B2bSourceRow = matched ?? {
      id: 'cruise-virtual',
      name: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return '当前页面'; } })(),
      type: guessSourceType(url),
      url,
      listSelector: '',
      titleSelector: '',
      companySelector: '',
      regionSelector: '',
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    const emit = (phase: B2bCollectProgress['phase'], detail?: string) =>
      onProgress?.({ current: 1, total: 1, sourceName: src.name, phase, detail });

    const summary: B2bCollectSummary = { collected: 0, created: 0, deduped: 0, sources: [], logs: [] };
    const keywords = (icp.keywords || []).filter(Boolean);

    emit('extracting', '人盯盘 · 分析当前页');

    const guest = findGuestWebContents(input.webContentsId, url);
    if (!guest) {
      summary.logs.push('找不到人工确认的页面（浏览器列可能已收起或页面已变更）');
      summary.events = [{ phase: 'error', level: 'error', message: '找不到人工确认的页面，请回 ③ 重新确认', action: { type: 'gotoManual', label: '去 ③ 人工调整' } }];
      return summary;
    }

    // P0-2 登录态探测（同 auto）：未登录早退 + 可操作事件
    try {
      await assertLoggedIn(guest, src.type);
    } catch (e) {
      const msg = (e as Error).message || '当前数据源未登录';
      summary.logs.push(`【登录态】${msg}`);
      summary.events = [{ phase: 'login', level: 'error', message: msg, action: { type: 'gotoManual', label: '去浏览器列登录' } }];
      emit('error', msg.slice(0, 80));
      return summary;
    }

    // P1-2 鼠标轨迹（只动不点）
    if (await injectMouseTrace(guest)) {
      summary.logs.push('已注入鼠标浏览轨迹（只移动不点击）');
    }

    // media 评论展开（同 auto 第一轮）
    if (src.type === 'media') {
      try {
        await guest.executeJavaScript(GUEST_EXPAND_COMMENTS);
        await sleep(1000 + Math.floor(Math.random() * 500));
      } catch { /* 展开失败不中断 */ }
    }

    // 文本快照 → 本地 ICP 匹配摘要（本页独立池）
    const pool = new Map<string, { url: string; text: string }>();
    let pageNow = url;
    try { pageNow = guest.getURL() || url; } catch { /* destroyed 走下面兜底 */ }
    let lastDigest: PageDigest | null = null;
    try {
      // V3 弱关联（T-05-056）：全量分块提取 → digest（无前置 ICP 过滤）→ 全量入页级池
      const raw = (await guest.executeJavaScript(GUEST_TEXT_SCRIPT_V2)) as import('./guest-scripts').GuestTextV2 | null;
      if (raw && Array.isArray(raw.blocks)) {
        const digest = buildPageDigest({
          url: pageNow,
          title: raw.title,
          headings: raw.headings,
          blocks: raw.blocks,
          lists: raw.lists,
          comments: raw.comments,
          keywords,
          siteKey: (() => { try { return new URL(pageNow).hostname.replace(/^www\./, ''); } catch { return undefined; } })(),
        });
        const added = addDigestToPool(pool, digest);
        lastDigest = digest;
        summary.logs.push(`本页全量摘要 ${added} 段（池 ${pool.size}，关键词命中 ${digest.keywordsHit.length}）`);
      }
    } catch { /* 忽略 */ }

    // DOM 兜底提取（确定性通道；media 软筛）
    try {
      const raw: unknown = await guest.executeJavaScript(buildExtractScript(src));
      const entries: RawEntry[] = Array.isArray(raw) ? (raw as RawEntry[]) : [];
      if (entries.length > 0) {
        const { rows } = buildCompanyRows(entries, src, icp, src.type === 'media' ? { mediaSoftFilter: true } : undefined);
        if (rows.length > 0) {
          const { created, deduped } = b2bCompanyUpsertBatch(rows);
          summary.collected += entries.length;
          summary.created += created;
          summary.deduped += deduped;
        }
      }
    } catch { /* 单次提取失败不中断 */ }

    // AI 终局整理（本页摘要，唯一 AI 调用点）
    let aiCfg: { provider: B2bCruiseAiConfig['provider']; model: string; baseUrl?: string; apiKey: string } | null = null;
    if (input.ai?.model) {
      try {
        const apiKey = await secureRead(SECURE_KEY.aiApiKey);
        if (apiKey) aiCfg = { provider: input.ai.provider, model: input.ai.model, baseUrl: input.ai.baseUrl, apiKey };
      } catch { /* Key 读取失败按无 AI 处理 */ }
    }
    // V3 AI 三段式摘要（T-06-048：看到/发现/总结；aiSummaryMode=off 跳过）
    if (aiCfg && (input.aiSummaryMode ?? 'ai') === 'ai' && lastDigest) {
      const r = await summarizePage(aiCfg, lastDigest);
      if (r.summary) {
        summary.logs.push(
          `AI 三段式：看到「${r.summary.saw}」发现 ${r.summary.found.length} 条｜${r.summary.summary}（${r.summary.relevance} ${r.summary.relevanceScore}）`
        );
        (summary.events ??= []).push({
          phase: 'ai',
          level: r.summary.relevance === 'noise' ? 'info' : 'success',
          message: `本页理解：${r.summary.saw}｜${r.summary.summary}`,
        });
      } else if (r.reason) {
        summary.logs.push(`AI 摘要失败（${r.reason}），以本地 digest 为准`);
      }
    }

    if (aiCfg && pool.size > 0) {
      emit('analyzing', `AI 整理本页 ${pool.size} 条摘要`);
      const digest = [...pool.values()]
        .slice(0, AI_DIGEST_MAX)
        .map((s, i) => `${i + 1}. [${s.url.slice(0, 60)}] ${s.text}`)
        .join('\n');
      const { leads, stats } = await aiExtractLeads(aiCfg, icp, digest);
      if (leads && leads.length > 0) {
        const entries = aiLeadsToEntries(leads, url);
        const { rows } = buildCompanyRows(entries, src, icp, { scoreBoost: 2, relevance: 'relevant' });
        if (rows.length > 0) {
          const { created, deduped } = b2bCompanyUpsertBatch(rows);
          summary.created += created;
          summary.deduped += deduped;
        }
        summary.logs.push(`AI 整理：本页摘要 ${pool.size} → 线索 ${entries.length} → 有效 ${rows.length}（评分+2）`);
      } else if (leads) {
        summary.logs.push(stats.unknownFields
          ? `AI 整理：本页 ${pool.size} 条摘要中未发现有用线索（白名单丢弃未知字段 ${stats.unknownFields} 个）`
          : `AI 整理：本页 ${pool.size} 条摘要中未发现有用线索`);
      } else {
        summary.logs.push('AI 整理失败（模型调用/解析），以选择器提取结果为准');
      }
    } else if (!aiCfg) {
      summary.logs.push(`未配置 AI 模型，本次仅本地 ICP 匹配（摘要 ${pool.size} 条）+ 选择器提取`);
    }

    summary.sources.push({
      name: `${src.name} · 本页`,
      count: summary.collected,
      ...(summary.collected === 0 && summary.created === 0 ? { error: '本页未提取到条目（可翻页后重试，或回 ③ 调整页面）' } : {}),
    });
    summary.events = [{
      phase: 'done',
      level: summary.created > 0 ? 'success' : 'info',
      message: `本页分析完成：新建 ${summary.created} 条线索（去重 ${summary.deduped}）`,
    }];
    emit('done', `本页新建 ${summary.created}`);
    return summary;
  } finally {
    setCollecting(false);
  }
}

/**
 * 自动巡航 v2（AI 驱动）：
 *   启动不重载人工确认的页面（直接驱动该 webview 原地滚动）；
 *   每页 = rounds 轮[拟人滚动 → DOM 兜底提取 → 累积文本/链接] + AI①线索分析入库
 *       + AI②挑选同源后续页 → 原地导航继续，直至页数/时长预算用尽或无新页。
 * 全程前台可见（就是在用户浏览器列里跑）；同源约束：AI 挑页不会跑出确认站点。
 * P1-1：mode=humanWatch（默认）委托给 b2bCruiseHumanStep 单页分析；mode=auto 才走整站循环。
 */
export async function b2bCruise(
  input: B2bCruiseInput,
  onProgress?: (p: B2bCollectProgress) => void
): Promise<B2bCollectSummary> {
  if ((input.mode ?? 'humanWatch') !== 'auto') {
    return b2bCruiseHumanStep(input, onProgress);
  }
  if (isCollecting()) throw new Error('自动巡航正在进行中，请等待完成后再试');
  const url = (input.url || '').trim();
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    throw new Error('巡航目标必须是 http/https 页面（请先在「人工调整」步确认页面）');
  }
  setCollecting(true);
  cruiseAbort = false;

  const icp = b2bIcpGet();
  if (!icp) { setCollecting(false); throw new Error('请先生成 ICP 画像（第 ① 步）'); }

  const rounds = Math.min(Math.max(1, input.rounds ?? 6), 20);
  const maxPages = Math.min(Math.max(1, input.maxPages ?? 4), 10);
  const totalUnits = maxPages * rounds;
  const deadline = Date.now() + 12 * 60 * 1000;

  // AI 配置：模型选择来自渲染层设置，Key 主进程注入；未配置 → DOM 选择器兜底
  let aiCfg: { provider: B2bCruiseAiConfig['provider']; model: string; baseUrl?: string; apiKey: string } | null = null;
  if (input.ai?.model) {
    try {
      const apiKey = await secureRead(SECURE_KEY.aiApiKey);
      if (apiKey) aiCfg = { provider: input.ai.provider, model: input.ai.model, baseUrl: input.ai.baseUrl, apiKey };
    } catch { /* Key 读取失败按无 AI 处理 */ }
  }

  // 定位人工确认的 webview：找不到 = 浏览器列已关闭/页面已变，拒绝盲跑
  const guest = findGuestWebContents(input.webContentsId, url);
  if (!guest) {
    setCollecting(false);
    throw new Error('找不到人工确认的页面（浏览器列可能已收起或页面已变更），请回 ③ 重新确认');
  }
  let startOrigin = '';
  try { startOrigin = new URL(url).origin; } catch { setCollecting(false); throw new Error('巡航目标 URL 非法'); }

  const matched = input.sourceId ? b2bSourceList().find((s) => s.id === input.sourceId) : undefined;
  const src: B2bSourceRow = matched ?? {
    id: 'cruise-virtual',
    name: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return '当前页面'; } })(),
    type: guessSourceType(url),
    url,
    listSelector: '',
    titleSelector: '',
    companySelector: '',
    regionSelector: '',
    enabled: true,
    createdAt: new Date().toISOString(),
  };

  const summary: B2bCollectSummary = { collected: 0, created: 0, deduped: 0, sources: [], logs: [] };
  const emit = (phase: B2bCollectProgress['phase'], detail?: string, current = 0) =>
    onProgress?.({ current, total: totalUnits, sourceName: src.name, phase, detail });

  /** 入库（DOM 条目 / AI 线索统一走 ③清洗④信号⑤评分管线），返回有效行数 */
  const ingest = (entries: RawEntry[], opts?: Parameters<typeof buildCompanyRows>[3]): number => {
    const { rows, filtered } = buildCompanyRows(entries, src, icp, opts);
    if (filtered > 0) summary.logs.push(`已过滤 ${filtered} 条非企业主体条目（昵称/标题碎片）`);
    if (rows.length === 0) return 0;
    const { created, deduped } = b2bCompanyUpsertBatch(rows);
    summary.collected += entries.length;
    summary.created += created;
    summary.deduped += deduped;
    return rows.length;
  };

  try {
    const visited = new Set<string>([url.split('#')[0]]);
    const queue: string[] = [url]; // 第 1 页 = 人工确认页：原地开始，绝不重载
    const snippetPool = new Map<string, { url: string; text: string }>(); // ICP 相关摘要池（实时匹配产出）
    const sessionDigests: PageDigest[] = []; // V3：每页全量 digest（AI 三段式原料，cap 60）
    const keywords = (icp.keywords || []).filter(Boolean);
    let pageIdx = 0;
    let searchFallbackUsed = false;

    // P0-2：巡航启动后第一轮滚动前探测登录态——未登录直接早退（不重试绕过），
    // return 而非 throw：避免进入外层 catch 造成重复日志；调用方靠 logs 判定
    try {
      await assertLoggedIn(guest, src.type);
    } catch (e) {
      const msg = (e as Error).message || '当前数据源未登录';
      summary.logs.push(`【登录态】${msg}——请在浏览器列完成登录后再开巡航`);
      summary.events = [{ phase: 'login', level: 'error', message: msg, action: { type: 'gotoManual', label: '去浏览器列登录' } }];
      emit('error', msg.slice(0, 80));
      return summary;
    }

    while (queue.length > 0 && pageIdx < maxPages && !cruiseAbort && Date.now() < deadline) {
      const pageUrl = queue.shift()!;
      pageIdx += 1;

      // 第 2+ 页：本地选出的同源后续页，原地导航（用户全程可见）
      if (pageIdx > 1) {
        if (guest.isDestroyed()) { summary.logs.push('浏览器页面已关闭，巡航中止'); break; }
        emit('navigating', pageUrl.slice(0, 60), (pageIdx - 1) * rounds);
        try {
          // P0-6：优先走人类路径（点 a 标签），找不到才回退 loadURL
          await humanNavigate(guest, pageUrl);
          await sleep(2200 + Math.floor(Math.random() * 1800));
          // P0-2：每页导航后探测登录态，未登录立即中止
          await assertLoggedIn(guest, src.type);
        } catch (e) {
          const msg = redactLog((e as Error).message || String(e)); // 错误回执脱敏（T-E10-004）
          // 未登录是硬错误，直接终止巡航（不重试绕过）
          if (/未登录/.test(msg)) {
            summary.logs.push(`【登录态】${msg}`);
            emit('error', msg.slice(0, 80));
            break;
          }
          summary.logs.push(`第 ${pageIdx} 页导航失败：${msg}`);
          continue;
        }
      }

      // 同源约束：页面被站点重定向出确认站点（或用户手动跑偏）→ 终止
      let pageNow = '';
      try { pageNow = guest.getURL(); } catch { /* destroyed 由下方兜底 */ }
      if (!pageNow.startsWith(startOrigin)) {
        summary.logs.push(`页面已离开确认站点（${pageNow.slice(0, 60)}），巡航终止`);
        break;
      }

      let pageRows = 0;
      const linkSeen = new Map<string, PageLink>();

      for (let r = 1; r <= rounds; r++) {
        if (cruiseAbort || Date.now() > deadline || guest.isDestroyed()) break;
        emit('extracting', `第 ${pageIdx}/${maxPages} 页 · 滚动 ${r}/${rounds}`, (pageIdx - 1) * rounds + r);

        // media 来源第一轮先展开评论区（不展开就拿不到评论内容，全程空跑）
        if (src.type === 'media' && r === 1) {
          try {
            await guest.executeJavaScript(GUEST_EXPAND_COMMENTS);
            await sleep(1200 + Math.floor(Math.random() * 800)); // 展开后等渲染
          } catch { /* 展开失败不中断，记录在事件里 */ }
        }

        // 拟人滚动（原地，用户可见）
        try { await guest.executeJavaScript(GUEST_SCROLL_SCRIPT); } catch { /* 滚动失败忽略 */ }
        // 轮间隔分层：模拟"读评论/看视频"——每 3 轮插入一次长停顿
        if (r % 3 === 0) {
          await sleep(5000 + Math.floor(Math.random() * 5000)); // 5–10 秒，长停顿
        } else {
          await sleep(2000 + Math.floor(Math.random() * 3000)); // 2–5 秒，正常阅读节奏
        }

        // 实时分析①：取页面文本 → 本地 ICP 匹配 → 相关摘要入池（零 AI 成本）
        // V3 弱关联（T-05-055）：全量分块提取 → digest → 全量入池（不再 ICP 前置过滤）
        try {
          const raw = (await guest.executeJavaScript(GUEST_TEXT_SCRIPT_V2)) as import('./guest-scripts').GuestTextV2 | null;
          if (raw && Array.isArray(raw.blocks)) {
            const digest = buildPageDigest({
              url: pageNow || pageUrl,
              title: raw.title,
              headings: raw.headings,
              blocks: raw.blocks,
              lists: raw.lists,
              comments: raw.comments,
              keywords,
              siteKey: (() => { try { return new URL(pageNow || pageUrl).hostname.replace(/^www\./, ''); } catch { return undefined; } })(),
            });
            const added = addDigestToPool(snippetPool, digest);
            sessionDigests.push(digest);
            if (sessionDigests.length > 60) sessionDigests.shift();
            if (added > 0) {
              emit('analyzing', `全量摘要 +${added} 段（池 ${snippetPool.size}）`, (pageIdx - 1) * rounds + r);
            }
          }
        } catch { /* 忽略 */ }

        // 同源链接候选（本地选页原料；V2 脚本带上下文）
        try {
          const links = (await guest.executeJavaScript(GUEST_LINKS_SCRIPT_V2)) as PageLink[] | null;
          if (Array.isArray(links)) for (const l of links) if (l?.href) linkSeen.set(l.href, l);
        } catch { /* 忽略 */ }

        // DOM 选择器兜底提取（AI 之外的确定性通道；media 来源软筛昵称/操作词）
        try {
          const raw: unknown = await guest.executeJavaScript(buildExtractScript(src));
          const entries: RawEntry[] = Array.isArray(raw) ? (raw as RawEntry[]) : [];
          if (entries.length > 0) {
            const n = ingest(entries, src.type === 'media' ? { mediaSoftFilter: true } : undefined);
            pageRows += n;
          }
        } catch { /* 单轮提取失败不中断 */ }
      }

      summary.sources.push({
        name: `${src.name} · 第${pageIdx}页`,
        count: pageRows,
        ...(pageRows === 0 ? { error: '本页选择器未提取到条目' } : {}),
      });

      // 本地选页：ICP 关键词给同源链接打分，挑出下一批要看的页面（零 AI 成本）
      if (pageIdx < maxPages && !cruiseAbort && Date.now() < deadline) {
        const candidates = [...linkSeen.values()];
        let nextUrls = pickNextLinks(candidates, visited, keywords, 3);
        // media 站点链接稀疏（SPA）时兜底：用 ICP 关键词构造站内搜索页（仅一次）
        if (nextUrls.length === 0 && src.type === 'media' && !searchFallbackUsed && keywords.length > 0) {
          searchFallbackUsed = true;
          const kw = keywords[0];
          const searchUrls = startOrigin.includes('douyin')
            ? [`https://www.douyin.com/search/${encodeURIComponent(kw)}?type=video`]
            : startOrigin.includes('kuaishou')
              ? [`https://www.kuaishou.com/search/${encodeURIComponent(kw)}`]
              : startOrigin.includes('baidu')
                ? [`https://www.baidu.com/s?wd=${encodeURIComponent(kw)}`]
                : [];
          nextUrls = searchUrls.filter((u) => u.startsWith(startOrigin));
          if (nextUrls.length > 0) summary.logs.push(`链接稀疏，已用 ICP 关键词「${kw}」构造站内搜索页`);
        }
        if (nextUrls.length === 0) {
          // 打分全空时退化为未访问前 2 条，保证"网站巡航"持续推进
          nextUrls = candidates
            .filter((l) => !visited.has(l.href.split('#')[0]))
            .slice(0, 2)
            .map((l) => l.href);
        }
        let enqueued = 0;
        for (const u of nextUrls) {
          const clean = u.split('#')[0];
          if (!clean.startsWith(startOrigin) || visited.has(clean)) continue;
          visited.add(clean);
          queue.push(clean);
          enqueued += 1;
          if (enqueued >= 3) break;
        }
        if (enqueued === 0) summary.logs.push('没有新的同源页面可继续，巡航结束');
      }
    }

    // V3 AI 三段式批量摘要（T-06-043）：每页 saw/found/summary + 会话总览（先于线索提炼）
    if (aiCfg && (input.aiSummaryMode ?? 'ai') === 'ai' && sessionDigests.length > 0 && !cruiseAbort) {
      emit('analyzing', `AI 三段式摘要 ${sessionDigests.length} 页`, totalUnits);
      const batch = await summarizeBatch(aiCfg, sessionDigests);
      const ok = batch.results.filter((r) => r.summary);
      if (ok.length > 0) {
        const rel: Record<'relevant' | 'partial' | 'noise', number> = { relevant: 0, partial: 0, noise: 0 };
        for (const r of ok) rel[r.summary!.relevance] += 1;
        summary.logs.push(
          `AI 三段式：${ok.length}/${sessionDigests.length} 页完成（relevant ${rel.relevant} / partial ${rel.partial} / noise ${rel.noise}）${batch.degraded ? `｜批量失败已降级逐页（${batch.reason}）` : ''}`
        );
        (summary.events ??= []).push({
          phase: 'ai',
          level: 'success',
          message: `AI 已看 ${ok.length} 页：relevant ${rel.relevant}、partial ${rel.partial}、noise ${rel.noise}`,
        });
        // 会话总览（R7：看到/发现/总结 的会话级归拢）
        const overview = await summarizeSessionOverview(aiCfg, ok.map((r) => r.summary!));
        if (overview) {
          summary.logs.push(`会话总览：${overview.saw}｜${overview.summary}`);
          (summary.events ??= []).push({ phase: 'ai', level: 'info', message: `总览：${overview.summary}` });
        }
      } else {
        summary.logs.push(`AI 三段式全部失败（${batch.reason ?? 'unknown'}），以本地 digest 为准`);
        (summary.events ??= []).push({
          phase: 'ai',
          level: 'error',
          message: `AI 摘要失败（${batch.reason ?? 'unknown'}）`,
          action: { type: 'retry', label: '重试巡航' },
        });
      }
    }

    // 终局一次性 AI 整理：全部 ICP 相关摘要 → 有用线索（整个巡航唯一一次 AI 调用）
    if (aiCfg && snippetPool.size > 0 && !cruiseAbort) {
      emit('analyzing', `AI 整理 ${snippetPool.size} 条 ICP 相关摘要`, totalUnits);
      const digest = [...snippetPool.values()]
        .slice(0, AI_DIGEST_MAX)
        .map((s, i) => `${i + 1}. [${s.url.slice(0, 60)}] ${s.text}`)
        .join('\n');
      const { leads, stats } = await aiExtractLeads(aiCfg, icp, digest);
      if (leads && leads.length > 0) {
        const entries = aiLeadsToEntries(leads, url);
        const aiRows = ingest(entries, { scoreBoost: 2, relevance: 'relevant' });
        summary.logs.push(`AI 整理：摘要 ${snippetPool.size} 条 → 线索 ${entries.length} 条 → 有效 ${aiRows} 条（评分+2）`);
        (summary.events ??= []).push({
          phase: 'ai', level: 'success',
          message: `AI 整理产出 ${aiRows} 条有效线索（评分+2）`,
        });
      } else if (leads) {
        summary.logs.push(stats.unknownFields
          ? `AI 整理：${snippetPool.size} 条摘要中未发现有用线索（白名单丢弃未知字段 ${stats.unknownFields} 个）`
          : `AI 整理：${snippetPool.size} 条摘要中未发现有用线索`);
        (summary.events ??= []).push({
          phase: 'ai', level: 'warn',
          message: '本批摘要未发现有用线索——可回 ① 检查 ICP 关键词是否过于宽泛',
          action: { type: 'gotoIcp', label: '回 ① 检查画像' },
        });
      } else {
        summary.logs.push('AI 整理失败（模型调用/解析），本次以选择器提取结果为准');
        (summary.events ??= []).push({
          phase: 'ai', level: 'error',
          message: 'AI 整理失败（模型调用/解析），以选择器提取结果为准',
          action: { type: 'retry', label: '重试巡航' },
        });
      }
    } else if (!aiCfg) {
      summary.logs.push(`未配置 AI 模型，本次巡航仅本地 ICP 匹配（摘要 ${snippetPool.size} 条，未做 AI 整理）+ 选择器提取`);
      (summary.events ??= []).push({
        phase: 'ai', level: 'warn',
        message: '未配置 AI 模型——AI 整理未执行，线索产量会显著受限',
        action: { type: 'gotoManual', label: '去设置配置模型' },
      });
    }

    const stopReason = cruiseAbort ? '（人工停止）' : Date.now() >= deadline ? '（达到时长上限）' : '';
    summary.logs.push(
      `自动巡航结束${stopReason}：${pageIdx} 页 · ICP 摘要 ${snippetPool.size} 条 → 提取 ${summary.collected} 条 → 新建 ${summary.created}（去重 ${summary.deduped}）`
    );
    (summary.events ??= []).push({
      phase: 'done',
      level: summary.created > 0 ? 'success' : 'info',
      message: `巡航结束${stopReason}：${pageIdx} 页 · 新建 ${summary.created} 条线索`,
    });
    emit('done', `摘要 ${snippetPool.size} 条 · 提取 ${summary.collected} 条 · 新建 ${summary.created}`);
  } catch (e) {
    const msg = redactLog((e as Error).message || String(e)); // 错误回执脱敏（T-E10-004）
    summary.sources.push({ name: src.name, count: 0, error: msg.slice(0, 120) });
    summary.logs.push(`自动巡航失败：${msg}`);
    (summary.events ??= []).push({
      phase: 'error', level: 'error', message: msg.slice(0, 160),
      action: { type: 'gotoManual', label: '回 ③ 检查页面' },
    });
    emit('error', msg.slice(0, 80));
  } finally {
    setCollecting(false);
    cruiseAbort = false;
  }
  return summary;
}
