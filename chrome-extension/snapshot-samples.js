/**
 * 快照候选容器样本归一化（v17.2.1）
 *
 * 扩展注入函数 extractInPage 在页面内只采 DOM 描述（零闭包依赖），
 * 本模块在 service worker 侧做纯归一化：属性优先级 / 空白折叠 / ≤120 截断 / top10 排序。
 * 与单测共用同一事实源，避免"注入函数引用模块外变量"的运行时缺陷。
 */

/** @typedef {{ ariaLabel?: string, title?: string, text?: string }} SnapshotNodeDesc */

/** 折叠空白 + 截断；属性优先级 aria-label > title > text */
export function normalizeSnapshotSample(node) {
  const n = node && typeof node === 'object' ? node : {};
  const pick = (k) => (typeof n[k] === 'string' ? n[k] : '');
  const raw = pick('ariaLabel') || pick('title') || pick('text');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * 候选容器 → topSelectors（按 count 倒序取前 10）。
 * @param {Array<{ selector: string, nodes: SnapshotNodeDesc[], count?: number }>} candidates
 */
export function buildTopSelectors(candidates) {
  return (Array.isArray(candidates) ? candidates : [])
    .map((c) => ({
      selector: String(c && c.selector ? c.selector : ''),
      count: typeof c?.count === 'number' ? c.count : Array.isArray(c?.nodes) ? c.nodes.length : 0,
      sample: normalizeSnapshotSample(Array.isArray(c?.nodes) && c.nodes.length ? c.nodes[0] : {}),
    }))
    .filter((x) => x.selector && x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}
