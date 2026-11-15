/**
 * 评论采集器契约（获客专题 v0.4 · doc4/A01）
 *
 * 一个渠道一个采集器文件：平台改版只修对应单文件（沿 doc3 渠道操作文件模式）。
 * 解析脚本以结构化方式在前台可见的内置会话内执行（executeJavaScript 允许范围见 doc4/01§四）。
 * 无法离线保证的选择器统一标注 TODO-SELECTOR，真实环境校准属悬置项 ISS-A04-03。
 */

import type { MiningCandidate, MiningRunTarget } from '../../../shared/contract';

export interface CollectorTarget {
  accountId?: string;
  url?: string;
  keyword?: string;
}

export interface ParsedComment {
  authorName: string;
  commentText: string;
}

export interface CommentCollector {
  platform: string;
  label: string;
  sourceType: 'owned' | 'public';
  /** 生成待采集 URL（自有渠道：评论管理页；公域：搜索结果页） */
  buildTargetUrls(target: MiningRunTarget): string[];
  /** 页面内执行的解析脚本（返回 ParsedComment[]；巡航中每轮滚动后重复执行，主进程按内容去重） */
  parseScript(url: string): string;
  /**
   * 可选：滚动脚本（巡航引擎每轮注入）。
   * stepPx = 本轮滚动步长（px），由主进程节奏控制器（rhythm.ts）逐轮随机取定注入，
   * 页内脚本不再自带 Math.random 步长（T-AC-003 随机化集中收编）。
   * 返回 { h: 页面总高, y: 当前滚动位 }，用于判断是否到底。
   * 缺省时引擎使用通用页面滚动（buildDefaultScrollScript）。
   */
  scrollScript?(url: string, stepPx: number): string;
  /**
   * 可选：下钻链接抽取脚本（如搜索页 → 视频详情页）。
   * 巡航引擎把抽取到的链接追加为二级目标（数量受 cruise.drillPerTarget 限制）。
   */
  extractLinksScript?(url: string): string;
  /**
   * 可选：点击下钻脚本（v1.1 拟人兜底）：链接抽取失败时，真实点击第一个视频卡片，
   * 由页面自身路由跳到详情/弹层（modal_id），引擎随后读取 location.href 入下钻队列。
   * 这是"人点进视频"的动作本身，不解析页面内容。
   */
  clickDrillScript?(): string;
  /** 可选：下钻诊断脚本（返回链接/卡片计数等，写执行日志定位"进不去评论区"原因） */
  drillDiagnosticScript?(): string;
  /** 下钻数量上限（缺省 6；0 = 该渠道不下钻） */
  maxDrillTargets?: number;
}

/** 行选择器规格：行容器 / 行内作者 / 行内文本 的候选选择器列表（按序取第一个命中） */
export interface RowSelectorSpec {
  rowSelectors: string[];
  authorSelectors: string[];
  textSelectors: string[];
}

/**
 * 生成通用「行 → 作者+文本」抽取脚本。
 * 多套选择器按序尝试，全部落空返回空数组（上层记 extractor_error 便于定位渠道文件）。
 */
export function buildRowExtractScript(spec: RowSelectorSpec): string {
  const specJson = JSON.stringify(spec);
  return `(() => {
    const spec = ${specJson};
    const rows = [];
    for (const rs of spec.rowSelectors) {
      try { document.querySelectorAll(rs).forEach((r) => rows.push(r)); } catch (e) {}
    }
    const pick = (root, sels) => {
      for (const s of sels) {
        try {
          const el = root.querySelector(s) || (root.matches && root.matches(s) ? root : null);
          if (el) return (el.textContent || '').trim();
        } catch (e) {}
      }
      return '';
    };
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      const authorName = pick(row, spec.authorSelectors);
      const commentText = pick(row, spec.textSelectors);
      if (!authorName || !commentText || authorName === commentText) continue;
      const key = authorName + '|' + commentText;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ authorName: authorName.slice(0, 60), commentText: commentText.slice(0, 500) });
    }
    return out;
  })()`;
}

/**
 * 通用滚动脚本：优先滚动「内部可滚动的列表容器」（如视频页评论侧栏），
 * 否则滚动整页；返回页面总高与当前滚动位，供引擎判断到底。
 * 步长 stepPx 由主进程节奏控制器逐轮取定注入（T-AC-003：随机化集中收编，
 * 页内不再散落 Math.random）；内部可滚容器的跳底行为保持不变。
 */
export function buildDefaultScrollScript(scrollContainerSelectors: string[] = [], stepPx = 600): string {
  const sels = JSON.stringify(scrollContainerSelectors);
  return `(() => {
    const sels = ${sels};
    for (const s of sels) {
      try {
        const el = document.querySelector(s);
        if (el && el.scrollHeight > el.clientHeight + 50) {
          el.scrollTop = el.scrollHeight;
          break;
        }
      } catch (e) {}
    }
    window.scrollBy(0, ${Math.round(stepPx)});
    return { h: document.body.scrollHeight, y: window.scrollY };
  })()`;
}

/** 解析结果 → 候选数组（统一截断与清洗；接受未校验的页面解析产物） */
export function toCandidates(
  platform: string,
  accountId: string | undefined,
  sourceType: 'owned' | 'public',
  contentRef: string,
  parsed: unknown[]
): MiningCandidate[] {
  const out: MiningCandidate[] = [];
  for (const raw of parsed) {
    const p = raw as Partial<ParsedComment> | null;
    if (!p) continue;
    const authorName = typeof p.authorName === 'string' ? p.authorName.trim() : '';
    const commentText = typeof p.commentText === 'string' ? p.commentText.trim() : '';
    if (!authorName || !commentText || authorName === commentText) continue;
    out.push({
      platform,
      accountId,
      contentRef,
      authorName: authorName.slice(0, 60),
      commentText: commentText.slice(0, 500),
      sourceType,
    });
  }
  return out;
}
