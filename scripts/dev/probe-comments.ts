/** 评论提取探针：打开一个视频 → 滚动 12 次 → 快照 + 多选择器试探，摸清评论 DOM */
process.env.ZHIKE_USER_DATA_DIR = process.env.HOME + '/Library/Application Support/智客 DTC';

const { startBridge, ensureExtensionConnected, browserCommand, bridgeStatus } =
  await import('../client/services/bridge/browser-bridge');
const log = (...a) => console.log('[probe]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cmd(action: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<unknown> {
  let lastErr: Error | null = null;
  for (let i = 0; i < 3; i++) {
    try { return await browserCommand(action, params, timeoutMs); }
    catch (err) {
      lastErr = err as Error;
      if (!/顶替|未连接|已断开/.test(lastErr.message)) throw err;
      log(`重试 ${i + 1}/3:`, lastErr.message);
      await sleep(1200);
    }
  }
  throw lastErr!;
}

const VIDEO = process.env.V || 'https://www.youtube.com/watch?v=wzbkeMwCt90';

await startBridge();
const ensure = await ensureExtensionConnected({ timeoutMs: 60_000 });
log('ensure:', JSON.stringify(ensure));
if (!ensure.connected) process.exit(2);

const opened = (await cmd('open_url', { url: VIDEO }, 40_000)) as { tabId: number };
log('视频已打开 tabId=', opened.tabId);

// 滚动 12 次（每次缓冲 1.5s），给评论区充分加载时间
for (let i = 0; i < 12; i++) {
  await cmd('click_next', { tabId: opened.tabId }, 15_000);
  await sleep(600);
}
log('滚动完成');

// 快照：看页面里有哪些候选容器
const snap = (await cmd('extract_page', { tabId: opened.tabId, snapshot: true, rule: { settleMs: 6000 } }, 60_000)) as {
  title?: string; url?: string; topSelectors?: Array<{ selector: string; count: number }>;
};
log('页面:', snap.title);
log('--- topSelectors（数量 Top 15） ---');
for (const s of (snap.topSelectors || []).sort((a, b) => b.count - a.count).slice(0, 15)) {
  log(`  ${s.count} × ${s.selector}`);
}

// 直接试探评论相关选择器
const candidates = [
  'ytd-comment-thread-renderer',
  'ytd-comments ytd-comment-thread-renderer',
  'ytd-comment-view-model-renderer',
  'ytd-comments #comments ytd-comment-view-model-renderer',
  '#content-text',
  'ytd-comments',
  '#comments #count',
];
log('--- 逐个试探 itemSelector ---');
for (const sel of candidates) {
  try {
    const r = (await cmd('extract_page', {
      tabId: opened.tabId,
      rule: { itemSelector: sel, fields: [{ name: 'author', selector: '#author-text' }, { name: 'text', selector: '#content-text' }], settleMs: 0 },
    }, 30_000)) as { records?: unknown[] };
    log(`  ${sel} → ${r.records?.length ?? 0} 条`);
  } catch (err) { log(`  ${sel} → 失败: ${(err as Error).message.slice(0, 80)}`); }
}
await cmd('close_tab', { tabId: opened.tabId }, 10_000);
process.exit(0);
