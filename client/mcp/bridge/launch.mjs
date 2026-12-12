/**
 * 智客 MCP 桥 · 客户端自动拉起（client/mcp/bridge/ 拆分模块）。
 *
 * 职责：客户端未运行时以 dev 编排拉起（build:electron + vite + electron），PID 文件防止
 * 「桥退出后重复 spawn」与「多桥重复拉起」。历史 bug（IT-11 后补）见 launchClient 注记。
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { PROJECT_ROOT, log } from './config.mjs';

/** 桥拉起的客户端子进程（模块级单例） */
let clientProc = null;

/** PID 文件：记录「已由本桥拉起的客户端」，桥退出后仍能识别避免重复 spawn */
function pidFile() {
  const dir = process.env.ZHIKE_USER_DATA_DIR || path.join(os.homedir(), 'Library', 'Application Support', '智客 DTC');
  return path.join(dir, '.zhike-bridge-client.pid');
}

function readPid() {
  try {
    const rec = JSON.parse(fs.readFileSync(pidFile(), 'utf8'));
    if (!Number.isInteger(rec.pid) || rec.pid <= 0) return null;
    process.kill(rec.pid, 0); // 存活探测；不存在抛 ESRCH
    return rec;
  } catch { return null; }
}

function writePid(proc) {
  try {
    fs.mkdirSync(path.dirname(pidFile()), { recursive: true });
    fs.writeFileSync(pidFile(), JSON.stringify({
      pid: proc.pid, startedAt: new Date().toISOString(), dbPath: path.join(path.dirname(pidFile()), 'ops.db'),
    }), { mode: 0o600 });
  } catch { /* PID 记录失败不阻断拉起 */ }
}

/**
 * 拉起客户端（dev 编排，约 20~30s）。
 * 已有本桥拉起的存活实例：复用，不重复 spawn。
 * 环境坑：ELECTRON_RUN_AS_NODE=1 必须去掉；沙箱需 --no-sandbox --disable-gpu；
 * 不设 NODE_ENV=production——曾因此加载旧渲染层构建，用户看到过期 UI（IT-11）。
 */
export function launchClient() {
  if (clientProc || process.env.ZHIKE_MCP_NO_AUTOLAUNCH === '1') return;
  const existing = readPid();
  if (existing) { log(`复用已拉起的客户端进程 pid=${existing.pid}`); return; }
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_ENV; // 交给 npm run dev 内部（wait-on 后以 development 启动 electron）
  log('客户端未运行，自动拉起智客 DTC（dev 编排，含渲染层构建，约 20~30s）…');
  clientProc = spawn(npmBin, ['run', 'dev'], {
    cwd: PROJECT_ROOT,
    env,
    detached: true,
    stdio: 'ignore',
  });
  writePid(clientProc);
  clientProc.on('exit', () => {
    clientProc = null;
    try { fs.unlinkSync(pidFile()); } catch { /* 已清理 */ }
  });
  clientProc.unref();
}
