/**
 * 桥实跑脚本（非测试，模拟客户端侧驱动）：拉起专用 Chrome 实例 → 验证扩展回连 →
 * 驱动 YouTube 找冻干设备(FDE)需求评论线索。
 * 运行：esbuild 打包后 node 执行（见 package 命令）；输出 JSON 落 docs/v2/场景日志/。
 */
process.env.ZHIKE_USER_DATA_DIR = process.env.HOME + '/Library/Application Support/智客 DTC';

const { startBridge, ensureExtensionConnected, bridgeStatus, browserCommand } =
  await import('../client/services/bridge/browser-bridge');

const fs = await import('node:fs');
const log = (...a) => console.log('[live]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 注意：经 vite runner 加载时 argv[2] 是模块路径，搜索词走环境变量 Q
const SEARCH_URL = 'https://www.youtube.com/results?search_query=' +
  encodeURIComponent(process.env.Q || 'freeze dryer machine');
const VIDEO_COUNT = 4;
const SCROLLS = 12; // 评论区懒加载：滚动必须够深（实跑验证 6 次不够，12 次 + 间隔才出评论）

/** 瞬时错误重试（扩展重连顶替/未连接）：最多 3 次，间隔 1.2s */
async function cmd(action: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<unknown> {
  let lastErr: Error | null = null;
  for (let i = 0; i < 3; i++) {
    try {
      return await browserCommand(action, params, timeoutMs);
    } catch (err) {
      lastErr = err as Error;
      const msg = lastErr.message;
      if (!/顶替|未连接|已断开|No tab/.test(msg)) throw err;
      log(`命令 ${action} 瞬时失败（${msg}），重试 ${i + 1}/3`);
      await sleep(1200);
    }
  }
  throw lastErr!;
}

const COMMENT_RULE = {
  itemSelector: 'ytd-comment-thread-renderer',
  fields: [
    { name: 'author', selector: '#author-text' },
    { name: 'text', selector: '#content-text' },
    { name: 'time', selector: '#published-time-text' },
    { name: 'likes', selector: '#vote-count-middle' },
  ],
  settleMs: 15000,
};

async function main() {
  /* ---------- 阶段 1：桥 + 专用实例 + 扩展回连 ---------- */
  await startBridge();
  log('bridge:', bridgeStatus());
  const ensure = await ensureExtensionConnected({ timeoutMs: 60_000 });
  log('ensure:', JSON.stringify(ensure));
  if (!ensure.connected) {
    console.error('[live] 扩展 60s 内未回连——检查专用实例是否启动/扩展是否加载');
    process.exit(2);
  }
  const tabs = await cmd('get_tabs', {}, 15_000);
  log('tabs:', JSON.stringify(tabs));

  /* ---------- 阶段 2：YouTube 搜索页 → 取视频候选 ---------- */
  log('打开搜索页:', SEARCH_URL);
  await cmd('open_url', { url: SEARCH_URL }, 40_000);
  await sleep(2000);
  const snap = await cmd('extract_page', { snapshot: true, rule: { settleMs: 6000 } }, 45_000);
  log('snapshot title:', snap.title, '| url:', snap.url);
  const anchors = Array.isArray(snap.anchorsSample) ? snap.anchorsSample : [];
  const seen = new Set();
  const videos = [];
  for (const a of anchors) {
    const m = /\/watch\?v=([\w-]+)/.exec(a.href || '');
    // 标题清洗：去掉时长前缀（如 "1:00:151:00:15正在播放"）与尾缀
    const title = (a.text || '').replace(/^\d{1,2}:\d{2}(?::\d{2})*\d{1,2}:\d{2}/, '').replace(/正在播放$/, '').trim();
    if (m && !seen.has(m[1]) && title.length > 5) {
      seen.add(m[1]);
      videos.push({ id: m[1], url: 'https://www.youtube.com/watch?v=' + m[1], title });
    }
    if (videos.length >= VIDEO_COUNT) break;
  }
  log('视频候选:', JSON.stringify(videos, null, 2));

  /* ---------- 阶段 3：逐视频滚动加载评论并提取 ---------- */
  const results = [];
  for (const v of videos) {
    try {
      log('打开视频:', v.title);
      const opened = await cmd('open_url', { url: v.url }, 40_000) as { tabId: number };
      const tabId = opened.tabId;
      for (let i = 0; i < SCROLLS; i++) {
        await cmd('click_next', { tabId }, 15_000); // 无 selector = 滚动一屏
        await sleep(600); // 评论区懒加载需要间隔
      }
      const data = await cmd('extract_page', { tabId, rule: COMMENT_RULE }, 45_000) as { records?: Array<Record<string, unknown>> };
      const comments = Array.isArray(data.records) ? data.records : [];
      results.push({ ...v, commentCount: comments.length, comments });
      log(`视频「${v.title}」提取评论 ${comments.length} 条`);
      await cmd('close_tab', { tabId }, 10_000);
    } catch (err) {
      log(`视频「${v.title}」失败:`, err.message);
      results.push({ ...v, commentCount: 0, comments: [], error: err.message });
    }
  }

  /* ---------- 阶段 4：落盘 ---------- */
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const outPath = `docs/v2/场景日志/youtube-fde-${stamp}.json`;
  fs.writeFileSync(outPath, JSON.stringify({ query: SEARCH_URL, collectedAt: new Date().toISOString(), bridge: bridgeStatus(), results }, null, 2));
  log('落盘:', outPath, '| 总评论数:', results.reduce((n, r) => n + r.commentCount, 0));
  process.exit(0);
}

main().catch((err) => { console.error('[live] fatal:', err); process.exit(1); });
