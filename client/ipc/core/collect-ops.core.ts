/**
 * IPC core · 采集触发/管理操作 —— 校验 + 形状取整的唯一实现。
 *
 * 与只读 core（facade 直转）不同，这组操作带边界校验（二选一/必填/URL 协议白名单），
 * 校验逻辑双侧共用：IPC handler 注入 collect facade 函数；MCP 工具注入 deps.collect
 * 桩（测试 spy 断言委托载荷）。业务语义本体在 services/collect/facade.ts。
 */
import { fail, requireStr } from './args';

type Delegate<A, R> = (input: A) => R;

/** 指挥扩展新开标签页（url 必须 http/https） */
export function coreExtOpen(a: Record<string, unknown>, open: Delegate<string, unknown>) {
  const url = a.url;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) fail('url 必须是合法 http(s) 地址');
  return open(url);
}

/** 关闭扩展侧标签页（tabId 必须为数字） */
export function coreExtClose(a: Record<string, unknown>, close: Delegate<number, unknown>) {
  const tabId = a.tabId;
  if (typeof tabId !== 'number') fail('tabId 必须是数字（zhike_ext_tabs 取得）');
  return close(tabId);
}

/** 当前页结构快照（tabId/settleMs 可选数值取整） */
export function coreExtSnapshot(a: Record<string, unknown>, snapshot: Delegate<{ tabId?: number; settleMs?: number }, unknown>) {
  const out: { tabId?: number; settleMs?: number } = {};
  if (a.tabId !== undefined) out.tabId = Number(a.tabId);
  if (a.settleMs !== undefined && Number.isFinite(Number(a.settleMs))) out.settleMs = Number(a.settleMs);
  return snapshot(out);
}

/** 保存/更新采集规则（rule 对象必填；JSON 契约校验在 facade） */
export function coreRuleSet(a: Record<string, unknown>, set: Delegate<unknown, unknown>) {
  const rule = a.rule;
  if (!rule || typeof rule !== 'object') {
    fail('缺少必填参数 rule（采集规则对象，如 { name: "列表页", startUrls: ["https://…"], fields: [{ name: "title", selector: ".t" }] }）');
  }
  return set(rule);
}

/** 执行采集任务（ruleId | rule 二选一；urls 可覆盖起始 URL） */
export function coreExtTaskRun(
  a: Record<string, unknown>,
  run: Delegate<{ rule?: unknown; ruleId?: string; urls?: string[] }, unknown>,
) {
  if ((!a.ruleId || typeof a.ruleId !== 'string') && (a.rule === undefined || a.rule === null)) {
    fail('缺少必填参数：ruleId 或 rule 二选一');
  }
  const urls = Array.isArray(a.urls) ? a.urls.filter((u): u is string => typeof u === 'string') : undefined;
  const input: { rule?: unknown; ruleId?: string; urls?: string[] } =
    a.rule !== undefined && a.rule !== null ? { rule: a.rule, urls } : { ruleId: a.ruleId as string, urls };
  return run(input);
}

/** 重试采集任务（断点续采） */
export function coreTaskRetry(a: Record<string, unknown>, retry: Delegate<string, unknown>) {
  return retry(requireStr(a, 'taskId'));
}

/** 暂停采集任务 */
export function coreTaskPause(a: Record<string, unknown>, pause: Delegate<string, unknown>) {
  return pause(requireStr(a, 'taskId'));
}

/** 导出采集数据集 CSV（taskId 必填；导出目录由调用方注入） */
export function coreDatasetExport(
  a: Record<string, unknown>,
  dirs: { exportDir?: string; dbDir: string },
  exportFn: Delegate<{ taskId: string; outPath?: string; exportDir?: string; dbDir?: string }, unknown>,
) {
  const taskId = typeof a.taskId === 'string' && a.taskId.trim() ? a.taskId.trim() : '';
  if (!taskId) fail('缺少必填参数 taskId');
  const outPath = typeof a.outPath === 'string' && a.outPath.trim() ? a.outPath.trim() : undefined;
  return exportFn({ taskId, outPath, exportDir: dirs.exportDir, dbDir: dirs.dbDir });
}

