/**
 * B端企业获客流水线 · ② 采集 + ③ 清洗 + ④ 信号识别 + ⑤ 评分（含采集管线与 DOM 提取脚本）
 */

import { getOrCreateContainer, runJs, sleepWaitUrl } from '../publish/browser/container';
import {
  b2bIcpGet,
  b2bSourceList,
  b2bCompanyUpsertBatch,
  type B2bIcpRow,
  type B2bSourceRow,
  type B2bCompanyRow,
} from '../sqlite';
import type { B2bCollectSummary, B2bSourceType } from '../../shared/contract';
import {
  uid,
  sleep,
  loadUrlWithTimeout,
  COMPANY_LIKE,
  type RawEntry,
  isCollecting,
  setCollecting,
} from './shared';

/** 类型兜底选择器（TODO-SELECTOR：真实站点校准优先走 UI 配置） */
const FALLBACK_LIST_SELECTOR: Record<B2bSourceType, string> = {
  bid: '.vT-srch-result-list-bid table tr, [class*="list"] li, table tr',
  recruit: '.job-primary, [class*="job"] li, [class*="list"] li',
  gongshang: '.company-item, [class*="company"] li, [class*="list"] li',
  b2b: '.offer-list li, [class*="offer"] div[data-type], [class*="list"] li',
  // 社媒/搜索（抖音/快手/百度等）：无稳定列表结构，兜底取"含链接的块级条目"，
  // 巡航提取到什么算什么（提取质量主要靠③人工把页面调到列表/评论区）
  media: 'a[class] div, [class*="item"], [class*="card"], li',
};

/** 构建数据源提取脚本：列表选择器可配置，缺省用类型兜底 */
export function buildExtractScript(src: B2bSourceRow): string {
  const cfg = {
    listSelector: src.listSelector || FALLBACK_LIST_SELECTOR[src.type],
    titleSelector: src.titleSelector,
    companySelector: src.companySelector,
    regionSelector: src.regionSelector,
  };
  return `(() => {
    const cfg = ${JSON.stringify(cfg)};
    const abs = (u) => { try { return new URL(u, location.href).href; } catch (e) { return ''; } };
    const nodes = document.querySelectorAll(cfg.listSelector);
    const out = [];
    for (const el of Array.from(nodes).slice(0, 60)) {
      const titleEl = cfg.titleSelector ? el.querySelector(cfg.titleSelector) : null;
      const a = el.tagName === 'A' ? el : el.querySelector('a');
      const pick = (sel) => { try { return sel ? (el.querySelector(sel)?.innerText || '').trim() : ''; } catch (e) { return ''; } };
      const title = ((titleEl || el).innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 200);
      if (!title) continue;
      out.push({
        title,
        url: a ? abs(a.getAttribute('href') || '') : '',
        company: pick(cfg.companySelector),
        region: pick(cfg.regionSelector),
      });
    }
    return out;
  })()`;
}

/** ③ 清洗：公司名归一（去公告词/括注/空白/公司后缀）——仅用于 dedupeKey 去重 */
export function cleanName(raw: string): string {
  return raw
    .replace(/(招标|中标|竞标|询价|采购|公告|公示|结果|候选人|磋商|谈判|邀请)/g, '')
    .replace(/[（(【\[].*?[)）\]】]/g, '')
    .replace(/[\s_\-—·、,，。;；:：/\\|]+/g, '')
    .replace(/(有限公司|有限责任公司|股份公司|股份有限公司|集团)$/g, '')
    .trim();
}

/** 显示名：轻度清洗（去公告词/括注/多余空白），保留公司全称 */
export function displayName(raw: string): string {
  return raw
    .replace(/(招标公告|中标公告|采购公告|结果公示|候选人公示)/g, '')
    .replace(/[（(【\[]\s*[)）\]】]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRegion(text: string | undefined, icp: B2bIcpRow): string {
  if (!text) return '';
  const hit = icp.regions.find((r) => r && text.includes(r));
  return hit ?? '';
}

/** normalizeRegion 的安全包装：text 为 undefined/null 时不抛异常 */
function normalizeRegionSafe(text: unknown, icp: B2bIcpRow): string {
  return normalizeRegion(typeof text === 'string' ? text : '', icp);
}

/* ---------- ④ 信号识别 ---------- */

export const SIGNAL_LABELS: Record<string, string> = {
  bid: '发标',
  recruit: '招聘扩张',
  finance: '融资',
  new: '新设立',
};

const SIGNAL_KEYWORDS: Array<{ key: string; words: string[] }> = [
  { key: 'bid', words: ['招标', '投标', '中标', '开标', '评标', '询价', '竞标', '采购公告', '竞争性', '单一来源', '磋商'] },
  { key: 'recruit', words: ['招聘', '诚聘', '急聘', '社招', '校招', '急招', '高薪', '岗位'] },
  { key: 'finance', words: ['融资', '获得投资', 'Pre-A', 'PreA', 'A轮', 'A 轮', 'B轮', 'B 轮', 'C轮', 'D轮', '天使轮', '天使融资', '战略融资', '股权融资', 'IPO', '上市', '新三板'] },
  { key: 'new', words: ['新注册', '新成立', '新设', '登记成立', '工商注册'] },
];

const SOURCE_BASE_SIGNAL: Record<B2bSourceType, string[]> = {
  bid: ['bid'],
  recruit: ['recruit'],
  gongshang: [],
  b2b: [],
  media: [],
};

function recognizeSignals(srcType: B2bSourceType, text: string): string[] {
  const set = new Set<string>(SOURCE_BASE_SIGNAL[srcType]);
  for (const sig of SIGNAL_KEYWORDS) {
    if (sig.words.some((w) => text.includes(w))) set.add(sig.key);
  }
  return [...set];
}

/* ---------- ⑤ 评分排序：ICP 命中 + 区域 + 信号权重 → 1-10 分 ---------- */

function scoreCompany(args: {
  name: string;
  text: string;
  region: string;
  signals: string[];
  icp: B2bIcpRow;
  hasUrl: boolean;
}): number {
  const { name, text, region, signals, icp, hasUrl } = args;
  let score = 1;
  const keywordHits = icp.keywords.filter((k) => k && (name.includes(k) || text.includes(k)));
  if (keywordHits.length > 0) score += 2;
  if (keywordHits.length > 1) score += 1;
  if (region) score += 2;
  if (signals.includes('bid')) score += 3; // 发标 = 最强购买信号
  if (signals.includes('finance')) score += 2;
  if (signals.includes('recruit')) score += 1;
  if (signals.includes('new')) score += 1;
  if (hasUrl) score += 1;
  return Math.max(1, Math.min(10, score));
}

/** 采集进度事件（主进程 → 渲染层 b2b:progress 事件） */
export interface B2bCollectProgress {
  current: number;
  total: number;
  sourceName: string;
  phase: 'loading' | 'extracting' | 'analyzing' | 'navigating' | 'done' | 'error';
  detail?: string;
}

/** 昵称/标题噪音特征词：media 来源软筛——丢弃这些纯昵称/操作词条目，
 *  不做"必须像企业"的强匹配（强匹配会让抖音评论/搜索结果几乎全扔）。 */
const NICKNAME_NOISE = /^(楼主|层主|回复|视频|赞|踩|关注|分享|收藏|查看更多|更多评论|展开|收起|点赞|评论|首页|上一页|下一页|加载更多|暂无|空)$/;

/** T-11-006：双键去重（key=类型隔离兼容旧数据；norm=跨类型归一） */
function makeDedupeKeys(rawName: string, srcType: B2bSourceType): { key: string; norm: string } {
  const clean = cleanName(rawName);
  return { key: `${clean}::${srcType}`, norm: clean };
}

/** ③清洗 + ④信号 + ⑤评分：提取条目 → 企业行（批量采集 / 自动巡航共用管线） */
export function buildCompanyRows(
  entries: RawEntry[],
  src: { type: B2bSourceType; url: string },
  icp: B2bIcpRow,
  opts?: {
    /** AI 识别线索的评分加成（AI 已按 ICP 筛过一遍，可信度更高） */
    scoreBoost?: number;
    /** 要求名称具备企业主体特征（强匹配，仅老路径用；media 不再用） */
    requireCompanyLike?: boolean;
    /** media 来源软筛：丢弃纯昵称/操作词条目（不做企业主体强匹配，
     *  真正的企业判定下沉到 AI 终局整理的 isCompany 字段） */
    mediaSoftFilter?: boolean;
    /** V3 弱关联标签（T-07-005..007）：noise=放弃入库；partial=低置信（评分夹取 [2,5]） */
    relevance?: 'relevant' | 'partial' | 'noise';
    relevanceScore?: number;
  }
): { rows: B2bCompanyRow[]; filtered: number } {
  // T-07-005：noise = 放弃入库（摘要已留日志）
  if (opts?.relevance === 'noise') return { rows: [], filtered: entries.length };
  const rows: B2bCompanyRow[] = [];
  let filtered = 0;
  for (const e of entries) {
    const rawName = String(e.company || e.title || '').slice(0, 80);
    if (!rawName) continue;
    const name = displayName(rawName);     // 显示名：保留公司全称
    const dedupe = cleanName(rawName);     // 去重名：去后缀归一
    if (!dedupe || dedupe.length < 2) { filtered += 1; continue; } // 归一后过短视为噪音
    // media 来源软筛：丢纯昵称/操作词，不做企业主体强匹配
    if (opts?.mediaSoftFilter && NICKNAME_NOISE.test(rawName.trim())) { filtered += 1; continue; }
    // 老路径（requireCompanyLike）保留向后兼容：默认不再对 media 启用
    if (opts?.requireCompanyLike && !COMPANY_LIKE.test(rawName)) { filtered += 1; continue; }
    const signals = recognizeSignals(src.type, `${e.title || ''} ${e.company || ''}`);
    const region = e.region || normalizeRegionSafe(e.title, icp);
    const keys = makeDedupeKeys(rawName, src.type);
    rows.push({
      id: uid('co'),
      icpId: icp.id,
      name: name.slice(0, 80) || dedupe,
      dedupeKey: keys.key,
      dedupeNorm: keys.norm,
      source: src.type,
      sourceUrl: e.url || src.url,
      website: '',
      region: region.slice(0, 20),
      scale: icp.sizeHint,
      signals,
      score: (() => {
        const base = Math.min(10, scoreCompany({
          name: rawName,
          text: e.title || '',
          region,
          signals,
          icp,
          hasUrl: Boolean(e.url),
        }) + (opts?.scoreBoost ?? 0));
        // T-07-006：partial 低置信评分夹取 [2,5]——可见但排后
        if (opts?.relevance === 'partial') return Math.max(2, Math.min(5, base));
        return base;
      })(),
      relevance: opts?.relevance,
      relevanceScore: opts?.relevanceScore,
      status: 'New',
      firstSeenAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  return { rows, filtered };
}

/** ②-⑤ 采集一轮：浏览每个启用数据源 → 提取 → 清洗去重 → 信号 → 评分 → 入库 */
export async function b2bCollect(
  onProgress?: (p: B2bCollectProgress) => void
): Promise<B2bCollectSummary> {
  if (isCollecting()) throw new Error('采集正在进行中，请等待完成后再试');
  setCollecting(true);

  const icp = b2bIcpGet();
  if (!icp) { setCollecting(false); throw new Error('请先生成 ICP 画像（第 ① 步）'); }
  const sources = b2bSourceList().filter((s) => s.enabled);
  if (sources.length === 0) { setCollecting(false); throw new Error('没有启用的数据源，请先在「数据源」中配置并启用'); }

  // 内嵌浏览方案：与浏览器列共享会话 + 前台可见（不弹独立窗口）
  const container = getOrCreateContainer('b2b-collect', 'B2B 采集', 'B2B', {
    embedded: true,
    partition: 'persist:embed-browser',
  });
  container.win.show();

  const summary: B2bCollectSummary = { collected: 0, created: 0, deduped: 0, sources: [], logs: [] };
  const total = sources.length;

  try {
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      const emit = (phase: B2bCollectProgress['phase'], detail?: string) =>
        onProgress?.({ current: i + 1, total, sourceName: src.name, phase, detail });

      try {
        emit('loading');
        await loadUrlWithTimeout(container.win, src.url, 30_000);
        await sleepWaitUrl(container, 6000);
        await sleep(1500); // 等列表渲染

        emit('extracting');
        const raw: unknown = await runJs(container, buildExtractScript(src));
        const entries: RawEntry[] = Array.isArray(raw) ? (raw as RawEntry[]) : [];
        if (entries.length === 0) {
          summary.sources.push({ name: src.name, count: 0, error: '未提取到条目（检查列表选择器配置）' });
          summary.logs.push(`${src.name}：0 条（选择器可能需要校准）`);
          emit('error', '未提取到条目');
          continue;
        }

        // ③ 清洗 + ④ 信号 + ⑤ 评分（media 来源软筛昵称/操作词，企业判定交 AI 终局整理）
        const { rows } = buildCompanyRows(entries, src, icp, {
          ...(src.type === 'media' ? { mediaSoftFilter: true } : {}),
        });
        const { created, deduped } = b2bCompanyUpsertBatch(rows);
        summary.collected += entries.length;
        summary.created += created;
        summary.deduped += deduped;
        summary.sources.push({ name: src.name, count: rows.length });
        summary.logs.push(`${src.name}：提取 ${entries.length} 条 → 有效 ${rows.length} 条 → 新建 ${created}（去重 ${deduped}）`);
        emit('done', `提取 ${entries.length} 条，新建 ${created}`);
      } catch (e) {
        const msg = (e as Error).message || String(e);
        summary.sources.push({ name: src.name, count: 0, error: msg.slice(0, 120) });
        summary.logs.push(`${src.name} 采集失败：${msg}`);
        emit('error', msg.slice(0, 80));
      }
    }
  } finally {
    setCollecting(false);
    try {
      if (container.embedded && container.attached) container.win.hide();
    } catch {}
  }
  return summary;
}
