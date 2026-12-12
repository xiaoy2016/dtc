/**
 * 稳定 opId 生成（纯 JS，无 Node/浏览器运行时依赖）。
 *
 * 同一逻辑操作（同 traceId + 工具名 + 参数）无论重试/重放多少次都得到同一 opId，
 * 供日志层幂等去重（LRU + SQLite 唯一索引）使用。
 * 参数先做 canonical JSON（对象 key 排序），避免 key 顺序不同导致同操作不同键。
 */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

/** FNV-1a 32bit 哈希（确定性、跨进程一致、够去重用）。 */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function stableOpId(traceId: string, toolName: string, args: unknown): string {
  return `op-${fnv1a(`${traceId}|${toolName}|${canonical(args)}`)}`;
}
