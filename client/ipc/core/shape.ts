/**
 * IPC core · 列表形状契约（v17.1 Contract v1）—— MCP / IPC 两侧列表类操作共用。
 *
 * 统一口径：规范字段 `items`（数组）+ `count`（本页条数）；旧业务字段
 * （leads/rules/tasks/records/...）指向同一数组保留一个版本，避免已有消费方一次性失效。
 * 设计依据见 docs/工作流/spec/v17.1-MCP接口契约.md §1.2/§1.3。
 */
export function listShape<T>(items: T[], legacyKey: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { items, count: items.length, [legacyKey]: items, ...extra };
}
