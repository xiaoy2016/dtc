/**
 * V3 拟人行为层（WP-09）——"虚拟人看屏幕"的参数与脚本来源（R6）。
 *
 * 原则：
 *  - 全部行为参数集中于此（T-09-001），引擎/管线不得散落 magic number；
 *  - 随机数用可种子 RNG（T-09-021，测试可复现）；
 *  - 只做"人在浏览"的动作：滚动、停顿、鼠标移动、搜索框打字；绝不触碰敏感元素（T-09-047 黑名单）。
 */
import type { B2bSourceType } from '../../shared/contract';

/* ---------- 可种子 RNG（T-09-021/022） ---------- */

/** mulberry32：同种子同序列，测试可复现 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 行为参数（T-09-001） ---------- */

export interface HumanBehavior {
  /** 单屏滚动步长占视口比例下/上界 */
  scrollStepMin: number;
  scrollStepMax: number;
  /** 单屏微步数（ease 曲线插值点） */
  scrollMicroSteps: number;
  /** 回滚概率 */
  rollbackProb: number;
  /** 阅读停顿 ms（对数正态 μ/σ，T-09-004） */
  pauseMuMs: number;
  pauseSigmaMs: number;
  /** 每轮长停顿概率（看视频/读长文） */
  longPauseProb: number;
  longPauseMinMs: number;
  longPauseMaxMs: number;
  /** 打字节奏 ms/字（T-09-015） */
  typeMinMs: number;
  typeMaxMs: number;
  /** 鼠标轨迹点数与步进时长 */
  tracePoints: number;
  traceStepMinMs: number;
  traceStepMaxMs: number;
}

export const BASE_BEHAVIOR: HumanBehavior = {
  scrollStepMin: 0.18,
  scrollStepMax: 0.4,
  scrollMicroSteps: 10,
  rollbackProb: 0.12,
  pauseMuMs: 2300,
  pauseSigmaMs: 0.45,
  longPauseProb: 0.18,
  longPauseMinMs: 5000,
  longPauseMaxMs: 10000,
  typeMinMs: 80,
  typeMaxMs: 150,
  tracePoints: 14,
  traceStepMinMs: 40,
  traceStepMaxMs: 90,
};

/** 站点类型倍率（T-09-018/019）：media 慢看 / 结构化快扫 */
const TYPE_MULTIPLIER: Record<B2bSourceType, number> = {
  media: 1.4,
  bid: 0.9,
  recruit: 1.0,
  gongshang: 0.85,
  b2b: 0.9,
};

/** 解析最终行为参数（T-09-019/020：siteType 倍率 + 种子） */
export function behaviorFor(siteType: B2bSourceType, seed?: number): { behavior: HumanBehavior; rand: () => number } {
  const m = TYPE_MULTIPLIER[siteType] ?? 1;
  const behavior: HumanBehavior = {
    ...BASE_BEHAVIOR,
    pauseMuMs: Math.round(BASE_BEHAVIOR.pauseMuMs * m),
    longPauseMinMs: Math.round(BASE_BEHAVIOR.longPauseMinMs * m),
    longPauseMaxMs: Math.round(BASE_BEHAVIOR.longPauseMaxMs * m),
  };
  return { behavior, rand: mulberry32(seed ?? Math.floor(Math.random() * 2 ** 31)) };
}

/** 对数正态停顿（T-09-004）：真人阅读时长的长尾分布 */
export function lognormalPause(rand: () => number, muMs: number, sigmaMs: number, minMs = 800, maxMs = 15000): number {
  const u1 = Math.max(rand(), 1e-9);
  const u2 = rand();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.round(Math.max(minMs, Math.min(maxMs, muMs * Math.exp(sigmaMs * z))));
}

/** ease-in-out 变速滚动曲线（T-09-003）：t∈[0,1] → 进度 */
export function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/* ---------- 敏感元素黑名单（T-09-012/047/048） ---------- */

export const SENSITIVE_BLACKLIST: RegExp[] = [
  /(点赞|关注|加好友|私信|发消息|送礼物)/,
  /(立即购买|加入购物车|下单|支付|付款|抢购)/,
  /^(评论|回复|转发|分享|收藏|举报)$/,
  /(登录|注册|验证码|忘记密码)/,
];

export function isSensitiveTarget(text: string): boolean {
  return SENSITIVE_BLACKLIST.some((re) => re.test(text));
}

/* ---------- 变速滚动脚本（T-09-002..006，T-05-028 指标回传） ---------- */

export interface ScrollOutcome { videoPause: boolean }

/**
 * 生成单轮滚动脚本：ease-in-out 微步 + 概率回滚 + 视频页长停顿标记。
 * 返回 {script, videoPause}——videoPause=true 时调用方插 8-12s 长停顿。
 */
export function buildScrollScript(behavior: HumanBehavior, rand: () => number, seedTag = 'r'): { script: string; videoPause: boolean } {
  const stepPct = behavior.scrollStepMin + rand() * (behavior.scrollStepMax - behavior.scrollStepMin);
  const dir = rand() < behavior.rollbackProb ? -1 : 1;
  const steps = behavior.scrollMicroSteps;
  const longPause = rand() < behavior.longPauseProb;
  const longMs = behavior.longPauseMinMs + Math.floor(rand() * (behavior.longPauseMaxMs - behavior.longPauseMinMs));
  const script = `(() => {
    const tag = ${JSON.stringify(seedTag)};
    const h = window.innerHeight;
    const total = Math.round(h * ${stepPct.toFixed(3)}) * ${dir};
    const N = ${steps};
    const ease = (t) => ${'t < 0.5 ? 2*t*t : 1 - Math.pow(-2*t + 2, 2) / 2'};
    let i = 0;
    const step = () => {
      i += 1;
      const from = ease((i - 1) / N);
      const to = ease(i / N);
      window.scrollBy(0, Math.round(total * (to - from)));
      if (i < N) setTimeout(step, 30 + Math.round(Math.random() * 40));
    };
    step();
    const hasVideo = Boolean(document.querySelector('video'));
    return { tag, done: true, videoPause: hasVideo && ${longPause ? 'true' : 'false'}, longMs: ${longMs} };
  })()`;
  return { script, videoPause: longPause };
}

/* ---------- 鼠标轨迹（T-09-007/008/010：贝塞尔 + 变速，只移动不点击） ---------- */

export interface TracePoint { x: number; y: number; delayMs: number }

/** 三次贝塞尔轨迹点（含变速延迟）；纯函数可测 */
export function generateBezierTrace(
  startX: number, startY: number, endX: number, endY: number,
  behavior: HumanBehavior, rand: () => number
): TracePoint[] {
  const points: TracePoint[] = [];
  const cp1 = { x: (startX + endX) / 2 + (rand() - 0.5) * 200, y: (startY + endY) / 2 + (rand() - 0.5) * 200 };
  const cp2 = { x: (startX + endX) / 2 + (rand() - 0.5) * 300, y: (startY + endY) / 2 + (rand() - 0.5) * 300 };
  const n = behavior.tracePoints;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    const x = mt ** 3 * startX + 3 * mt * mt * t * cp1.x + 3 * mt * t * t * cp2.x + t ** 3 * endX;
    const y = mt ** 3 * startY + 3 * mt * mt * t * cp1.y + 3 * mt * t * t * cp2.y + t ** 3 * endY;
    // 变速：中段快、两端慢（ease 同族）
    const speed = 0.6 + easeInOut(t) * 0.8;
    const delay = Math.round((behavior.traceStepMinMs + rand() * (behavior.traceStepMaxMs - behavior.traceStepMinMs)) / speed);
    points.push({ x: Math.round(x), y: Math.round(y), delayMs: delay });
  }
  return points;
}

/* ---------- 搜索框人类路径填词（T-09-033..034/014..016，S10） ---------- */

/** 搜索框候选选择器（每站精确选择器在 WP-10 适配器覆盖此兜底） */
export const SEARCH_INPUT_HINTS = [
  'input[type="search"]',
  '#kw', 'input[name="wd"]', '#sb_form_q', '#alisearch-keywords',
  '[class*="search"] input', '[data-e2e*="searchbar"] input',
  'input[type="text"]',
];

/**
 * 生成"移动→聚焦→逐字打字→回车"页内脚本（人类路径搜索）。
 * 安全边界：只聚焦搜索输入框、只提交搜索——绝不触碰黑名单元素（T-09-048）。
 */
export function buildSearchFillScript(kw: string, behavior: HumanBehavior, rand: () => number): string {
  const hints = JSON.stringify(SEARCH_INPUT_HINTS);
  const charsJson = JSON.stringify([...kw]);
  return `(async () => {
    const hints = ${hints};
    const chars = ${charsJson};
    const vis = (el) => Boolean(el && (el.offsetParent !== null || el === document.activeElement));
    let input = null;
    for (const sel of hints) {
      for (const el of document.querySelectorAll(sel)) {
        if (vis(el)) { input = el; break; }
      }
      if (input) break;
    }
    if (!input) return { ok: false, reason: 'no-input' };
    const sensitive = /(点赞|关注|私信|购买|支付|加好友)/;
    const label = ((input.closest('form')?.innerText) || document.body.innerText || '').slice(0, 200);
    if (sensitive.test(label)) return { ok: false, reason: 'sensitive-context' };
    input.focus();
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const setVal = (v) => {
      proto?.set?.call(input, v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal('');
    for (const ch of chars) {
      await new Promise((r) => setTimeout(r, ${behavior.typeMinMs} + Math.floor(Math.random() * (${behavior.typeMaxMs - behavior.typeMinMs}))));
      setVal(input.value + ch);
    }
    await new Promise((r) => setTimeout(r, 300 + Math.floor(Math.random() * 400)));
    const enter = (type) => input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    enter('keydown'); enter('keypress'); enter('keyup');
    const btn = document.querySelector('button[type="submit"], [class*="search"] button, #su, .search-btn');
    if (btn && !sensitive.test((btn.innerText || '').trim())) btn.click();
    return { ok: true, typed: chars.length };
  })()`;
}
