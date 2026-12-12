/**
 * 代理容错（真机反馈 ERR_PROXY_CONNECTION_FAILED）：系统配置了 HTTP 代理但代理软件未运行时，
 * 页面加载全部失败（-130）。对指定 session 探测系统代理端口：不可达 → 降级直连；可达 → 保持跟随系统。
 */
import { type Session } from 'electron';
import net from 'node:net';

function portAlive(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok: boolean) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** 返回 'direct'（已降级）或 'system'（跟随系统） */
export async function applyProxyFallback(s: Session, probeUrl = 'https://www.baidu.com'): Promise<'direct' | 'system'> {
  try {
    const resolved = await s.resolveProxy(probeUrl); // 形如 "PROXY 127.0.0.1:7897; DIRECT"
    const m = /PROXY\s+([^;:]+):(\d+)/i.exec(resolved);
    if (!m) return 'system';
    if (await portAlive(m[1], Number(m[2]))) return 'system';
    await s.setProxy({ mode: 'direct' });
    return 'direct';
  } catch {
    return 'system';
  }
}
