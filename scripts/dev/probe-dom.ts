/** DOM 探针：带 CDP 启动实例 → 开视频滚动 → Runtime.evaluate 列出评论区真实标签名 */
process.env.ZHIKE_USER_DATA_DIR = process.env.HOME + '/Library/Application Support/智客 DTC';

const { spawn } = await import('node:child_process');
const path = await import('node:path');
const WebSocket = (await import('ws')).default;
const { startBridge, ensureExtensionConnected, browserCommand } =
  await import('../client/services/bridge/browser-bridge');
const log = (...a) => console.log('[dom]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const profile = path.join(process.env.ZHIKE_USER_DATA_DIR!, 'zhike-collect-profile');
const extDir = path.resolve(process.cwd(), 'chrome-extension');
const bin = path.join(process.env.ZHIKE_USER_DATA_DIR!, 'chrome-cft', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');

// 先杀旧实例再带 CDP 拉起（旧实例 SW 退避可能长达 30s，等它不如重启）
spawn('pkill', ['-f', 'zhike-collect-profile'], { stdio: 'ignore' });
await sleep(2500);
await startBridge();
const child = spawn(bin, [
  `--user-data-dir=${profile}`, `--load-extension=${extDir}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=9223', 'about:blank',
], { detached: true, stdio: 'ignore' });
child.unref?.();
log('CfT 带CDP pid=', child.pid);
const ensure = await ensureExtensionConnected({ timeoutMs: 60_000 });
log('ensure:', JSON.stringify(ensure));
if (!ensure.connected) process.exit(2);
await sleep(2000);

const cdpEval = (expr: string): Promise<unknown> => new Promise((resolve, reject) => {
  fetch('http://127.0.0.1:9223/json/list').then((r) => r.json()).then(async (targets) => {
    const page = targets.find((t: { type: string; url: string }) => t.type === 'page' && t.url.includes('youtube.com/watch'));
    if (!page) return reject(new Error('无视频页 target'));
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })));
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id === 1) { ws.close(); resolve(msg.result?.result?.value ?? msg.result); }
    });
    ws.on('error', reject);
  }).catch(reject);
});

const opened = (await browserCommand('open_url', { url: process.env.V || 'https://www.youtube.com/watch?v=wzbkeMwCt90' }, 40_000)) as { tabId: number };
for (let i = 0; i < 10; i++) { await browserCommand('click_next', { tabId: opened.tabId }, 15_000); await sleep(500); }
log('视频已打开并滚动完成');

const tags = await cdpEval(`
  (() => {
    const root = document.querySelector('ytd-comments #contents');
    if (!root) return 'NO #contents';
    const out = [];
    for (let i = 0; i < Math.min(3, root.children.length); i++) {
      const c = root.children[i];
      out.push(i + ': ' + c.tagName + ' id=' + c.id + ' class=' + (c.className || '').toString().slice(0, 60));
    }
    // 带 comment 语义的自定义元素
    const semantic = [...new Set([...root.querySelectorAll('*')].map((e) => e.tagName).filter((t) => /comment|thread/i.test(t)))];
    out.push('comment语义标签: ' + semantic.join(', '));
    return out.join('\\n');
  })()
`);
log('--- #contents 前几个子元素 + comment 语义标签 ---');
log(tags);

const sample = await cdpEval(`
  (() => {
    const el = document.querySelector('ytd-comments #contents')?.children?.[1] || document.querySelector('ytd-comments #contents')?.children?.[0];
    if (!el) return '(无)';
    // 找第一条评论文本所在元素
    const txt = [...el.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && (e.textContent || '').trim().length > 40).slice(0, 3);
    return '容器: ' + el.tagName + ' id=' + el.id + '\\n' + txt.map((e) => e.tagName + ' | ' + (e.textContent || '').trim().slice(0, 80)).join('\\n');
  })()
`);
log('--- 第一条评论的文本元素样本 ---');
log(sample);
process.exit(0);
