/**
 * 桥诊断脚本：startBridge + 手动拉起 CfT（--enable-logging + CDP 9223）→
 * 交叉取证：① 桥是否收到扩展回连 ② CDP 是否有 chrome-extension SW target ③ chrome_debug.log 扩展行。
 */
process.env.ZHIKE_USER_DATA_DIR = process.env.HOME + '/Library/Application Support/智客 DTC';

const { spawn } = await import('node:child_process');
const fs = await import('node:fs');
const path = await import('node:path');
const { startBridge, bridgeStatus } = await import('../client/services/bridge/browser-bridge');

const profile = path.join(process.env.ZHIKE_USER_DATA_DIR!, 'chrome-collect-profile');
// 注意：绝不能 rm -rf profile——若旧实例正在使用会破坏 Chrome 单例锁，导致双实例双 SW 互相顶替连接
const extDir = path.resolve(process.cwd(), 'chrome-extension');
const bin = path.join(
  process.env.ZHIKE_USER_DATA_DIR!, 'chrome-cft', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing',
);
const log = (...a) => console.log('[diag]', ...a);

await startBridge();
log('bridge:', bridgeStatus());
fs.mkdirSync(profile, { recursive: true });

const child = spawn(bin, [
  `--user-data-dir=${profile}`,
  `--load-extension=${extDir}`,
  '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--no-sandbox',
  '--enable-logging', '--v=0',
  '--remote-debugging-port=9223',
  'about:blank',
], { detached: true, stdio: 'ignore' });
child.unref?.();
log('CfT 已拉起 pid=', child.pid, 'bin=', bin);

const cdpQuery = async () => {
  try {
    const res = await fetch('http://127.0.0.1:9223/json/list');
    const ts = (await res.json()) as Array<{ type: string; url: string }>;
    const ext = ts.filter((t) => t.url.includes('chrome-extension'));
    log(`CDP targets=${ts.length} 扩展targets=${ext.length}`);
    for (const t of ext) log(' ★ 扩展SW:', t.url);
    return ext.length > 0;
  } catch (err) { log('CDP 未就绪:', (err as Error).message); return false; }
};

const started = Date.now();
let extLoaded = false;
while (Date.now() - started < 45_000) {
  if (bridgeStatus().connected) log(`✅ 扩展已回连桥（${Date.now() - started}ms）`);
  if (!extLoaded && Date.now() - started > 8000) extLoaded = await cdpQuery();
  if (bridgeStatus().connected && extLoaded) break;
  await new Promise((r) => setTimeout(r, 1500));
}

const dbg = path.join(profile, 'chrome_debug.log');
if (fs.existsSync(dbg)) {
  const lines = fs.readFileSync(dbg, 'utf8').split('\n').filter((l) => /extension/i.test(l));
  log('--- chrome_debug.log 扩展相关（前 12 行） ---');
  for (const l of lines.slice(0, 12)) log(l.slice(0, 160));
} else log('(无 chrome_debug.log)');

log('最终:', JSON.stringify({ bridge: bridgeStatus(), extLoaded }));
process.exit(0);
