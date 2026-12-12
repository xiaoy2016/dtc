/**
 * 智客 MCP 桥 · 实例发现（client/mcp/bridge/ 拆分模块）。
 *
 * 职责：扫描端口段上的 GET /health，校验「连到的是同一个数据目录的客户端实例」
 * （v18.1 T5：防误连到残留的、指向不同 userData 的客户端进程）。
 */
import http from 'node:http';
import path from 'node:path';
import { PORT_SCAN_START, PORT_SCAN_END, DIRECT_URL } from './config.mjs';

/** GET /health 探测（短超时，端口未监听时快速返回 not ok） */
export function healthCheck(url, timeoutMs = 300) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve({ ok: false });
        try { resolve({ ok: true, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch { resolve({ ok: true, data: {} }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    req.on('error', () => resolve({ ok: false }));
  });
}

/** v18.1 T5：校验 health 返回的 dbPath 是否与本桥期望一致（残留实例指向别的库则拒绝）。 */
export function dbPathMatches(health) {
  const expected = process.env.ZHIKE_USER_DATA_DIR
    ? path.join(process.env.ZHIKE_USER_DATA_DIR, 'ops.db') : '';
  if (!expected || !health?.dbPath) return true; // 无期望值 或 旧客户端 health 无 dbPath：不阻断（向后兼容）
  return path.resolve(health.dbPath) === path.resolve(expected);
}

/**
 * 发现客户端内嵌 MCP 的 URL：
 * ZHIKE_MCP_HTTP_URL 直连模式（测试/高级用途）→ 健康即用；
 * 否则扫描端口段，有明确 dbPath 匹配的实例优先（向后兼容旧客户端）。
 * 返回 null = 未发现可用实例。
 */
export async function discoverUrl() {
  if (DIRECT_URL) {
    const h = await healthCheck(DIRECT_URL);
    return h.ok && dbPathMatches(h.data) ? DIRECT_URL : null;
  }
  const candidates = [];
  for (let p = PORT_SCAN_START; p <= PORT_SCAN_END; p++) {
    const url = `http://127.0.0.1:${p}`;
    const h = await healthCheck(url);
    if (!h.ok || !dbPathMatches(h.data)) continue;
    candidates.push({ url, matched: process.env.ZHIKE_USER_DATA_DIR ? Boolean(h.data?.dbPath) : false });
  }
  const best = candidates.find((c) => c.matched) ?? candidates[0];
  return best?.url ?? null;
}
