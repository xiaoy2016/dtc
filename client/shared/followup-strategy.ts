/**
 * v17.6 跟进策略运行时工具（纯函数，无副作用）。
 * 契约类型定义在 contract.ts（只含类型）；这里只放 JSON 序列化/宽松解析，供 db 层与 MCP 双侧复用。
 * 纪律：空串 / 非法 JSON / 结构不符一律返回 null——策略是附属文档，解析失败不得阻塞线索详情渲染。
 */
import type { FollowUpStrategy } from './contract';

/** 宽松解析策略 JSON：非法输入返回 null，不抛错 */
export function parseFollowUpStrategy(raw: unknown): FollowUpStrategy | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const s = parsed as Partial<FollowUpStrategy>;
  if (s.intentLevel !== 'high' && s.intentLevel !== 'medium' && s.intentLevel !== 'low') return null;
  if (!Array.isArray(s.steps)) return null;
  return s as FollowUpStrategy;
}

/** 序列化策略为可存 TEXT 的字符串；无值/非法对象返回空串 */
export function stringifyFollowUpStrategy(value: unknown): string {
  const parsed = parseFollowUpStrategy(value);
  return parsed ? JSON.stringify(parsed) : '';
}
