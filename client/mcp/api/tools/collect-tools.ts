/**
 * 采集域 MCP 工具（15，B3：本地 Chrome 扩展通道 + 通用采集引擎 + 全链溯源）—— tools.ts 拆分产物
 *
 * 域服务由 deps.collect 注入（collect facade）；校验收口 ipc/core/collect-ops.core.ts
 * （collect:* IPC 通道同一实现）。本文件只做 MCP 形状适配。
 */
import * as path from 'node:path';
import type { McpHttpDeps, McpTool } from './shared';
import { s, registrar, requireStr, need } from './shared';
import { listShape } from '../../../ipc/core/shape';
import {
  coreExtOpen, coreExtClose, coreExtSnapshot, coreRuleSet, coreExtTaskRun,
  coreTaskRetry, coreTaskPause, coreDatasetExport,
} from '../../../ipc/core/collect-ops.core';

/** 注册采集域工具（15） */
export function registerCollectTools(list: Map<string, McpTool>, deps: McpHttpDeps): void {
  const reg = registrar(list);
  const col = deps.collect;

  reg({
    def: { name: 'zhike_ext_status', description: '浏览器桥连接状态：listening（桥监听）/port/connected（Chrome 扩展是否已连上）。采集前先探测；未连接时客户端会自动拉起专用采集 Chrome 实例（无需手动配置）', inputSchema: s('无参数') },
    run() { const f = col?.extStatus; if (!f) return need('采集'); return f(); },
  });
  reg({
    def: { name: 'zhike_ext_tabs', description: '列出扩展侧全部 http(s) 标签页：返回 {items, count}（items=[{id,title,url}]；chrome:// 特权页不返回）。规则校准先取 tabId 再 zhike_ext_snapshot', inputSchema: s('列出标签页') },
    // collectFacade.extTabs() 经 browserCommand 走 ws 往返，是 async；必须先 await 拿到数组再包契约形状。
    // 直接把 Promise 传给 listShape 会得到 {items:{}, tabs:{}}（Promise 无 length、序列化成 {}）——v17.1 真机暴露。
    async run() {
      const f = col?.extTabs; if (!f) return need('采集');
      return listShape(await f() as unknown[], 'tabs');
    },
  });
  reg({
    def: { name: 'zhike_ext_open', description: '指挥扩展新开标签页加载目标 URL（http/https，等页面 complete 后返回 tabId）——规则校准前的开页动作，采集流程无需用户手动开页', inputSchema: s('打开目标页', { url: '目标页 http(s) 地址' }, ['url']) },
    run(args) {
      const f = col?.extOpen; if (!f) return need('采集');
      // 校验收口 core/collect-ops.core.ts（collect:extOpen IPC 通道同一实现）
      return coreExtOpen(args, f);
    },
  });
  reg({
    def: { name: 'zhike_ext_close', description: '关闭扩展侧标签页（校准/采集后的临时页清理）', inputSchema: s('关闭标签页', { tabId: '标签页 id（zhike_ext_open 或 zhike_ext_tabs 返回）' }, ['tabId']) },
    run(args) {
      const f = col?.extClose; if (!f) return need('采集');
      return coreExtClose(args, f);
    },
  });
  reg({
    def: { name: 'zhike_ext_snapshot', description: '当前页结构快照（{title,url,anchorsSample,topSelectors}，topSelectors[] 含 sample≤120 字符文本样本，供 AI 编写采集规则 itemSelector/fields/pagination）；tabId 缺省取活动标签页；settleMs 水合等待毫秒（默认 4000，重水合页建议 6000+）', inputSchema: s('当前页结构快照', { tabId: { type: 'number', description: '目标标签页 id（可选）' }, settleMs: { type: 'number', description: '水合等待毫秒（可选，默认 4000）' } }) },
    run(args) {
      const f = col?.extSnapshot; if (!f) return need('采集');
      return coreExtSnapshot(args, f);
    },
  });
  reg({
    def: { name: 'zhike_rule_set', description: '保存/更新采集规则（JSON 契约：{name, startUrls, itemSelector?, fields:[{name,selector,attr?}], pagination?, limits?}；同 id 保存 version+1 留痕）。返回 {id, version}', inputSchema: s('保存采集规则', { rule: '{ name, startUrls, fields, itemSelector?, pagination?, limits? }（rule.id 缺省自动生成）' }, ['rule']) },
    run(args) {
      const f = col?.ruleSet; if (!f) return need('采集');
      return coreRuleSet(args, f);
    },
  });
  reg({
    def: { name: 'zhike_rule_list', description: '列出全部采集规则：返回 {items, count}（items=[{id,name,version,startUrls,fields,updatedAt}]；旧字段 rules 兼容一版）', inputSchema: s('无参数') },
    run() {
      const f = col?.ruleList; if (!f) return need('采集');
      return listShape(f() as unknown[], 'rules');
    },
  });
  reg({
    def: { name: 'zhike_ext_task_run', description: '执行采集任务：ruleId（已存规则）或 rule（内联规则）二选一，urls 可覆盖起始 URL。立即返回 taskId + estimatedSeconds（URL 数×(settleMs+1500ms) 粗估，不含翻页）后台执行，进度用 zhike_task_status 轮询、结果用 zhike_dataset_list 读取', inputSchema: s('执行采集任务', { ruleId: '已存规则 id（与 rule 二选一）', rule: '内联规则对象（与 ruleId 二选一）', urls: { type: 'array', items: { type: 'string' }, description: '覆盖规则 startUrls 的起始 URL（可选）' } }) },
    run(args) {
      const f = col?.extTaskRun; if (!f) return need('采集');
      return coreExtTaskRun(args, f);
    },
  });
  reg({
    def: { name: 'zhike_task_status', description: '查询采集任务详情：任务行（status/total/done/failed/collected 提取条数/skipped 去重跳过条数/pagesVisited 采集页数/paginates 翻页次数/finished_at）+ 条目明细（每 URL 的 pending|ok|failed|skipped 与 attempts；ok 条目带 evidencePath=原网站内容截图路径，执行台溯源可查看）。Done 且 0 条入库时看 skipped>0 即「全被去重」', inputSchema: s('查询采集任务', { taskId: '任务 id（zhike_ext_task_run 返回）' }, ['taskId']) },
    run(args) {
      const f = col?.taskStatus; if (!f) return need('采集');
      return f(requireStr(args, 'taskId'));
    },
  });
  reg({
    def: { name: 'zhike_task_list', description: '列出采集任务（新任务在前，默认 50 条）：返回 {items, count}（items=任务数组，含状态/进度/规则/时间；旧字段 tasks 兼容一版）', inputSchema: s('列出采集任务', { limit: { type: 'number', description: '条数上限，默认 50' } }) },
    run(args) {
      const f = col?.taskList; if (!f) return need('采集');
      const limit = Number((args as { limit?: unknown }).limit);
      return listShape(f(Number.isFinite(limit) && limit > 0 ? limit : 50) as unknown[], 'tasks');
    },
  });
  reg({
    def: { name: 'zhike_task_retry', description: '重试采集任务：failed/skipped（暂停中断）条目重置 pending 后台续跑同一任务（断点续采）', inputSchema: s('重试采集任务', { taskId: '任务 id' }, ['taskId']) },
    run(args) {
      const f = col?.taskRetry; if (!f) return need('采集');
      return coreTaskRetry(args, f);
    },
  });
  reg({
    def: { name: 'zhike_task_pause', description: '暂停采集任务（置 Paused；同进程在下一个 extract/click 前立即停止，跨进程下一轮循环前停止；已采部分保留，pending 条目留给续采）', inputSchema: s('暂停采集任务', { taskId: '任务 id' }, ['taskId']) },
    run(args) {
      const f = col?.taskPause; if (!f) return need('采集');
      return coreTaskPause(args, f);
    },
  });
  reg({
    def: { name: 'zhike_dataset_list', description: '查询采集数据集（去重后的结构化记录）：返回 {items, count}（items=[{id,taskId,ruleId,url,record,capturedAt}]；旧字段 records 兼容一版）。可按 taskId 过滤，limit 默认 100', inputSchema: s('查询采集数据集', { taskId: '任务 id（可选）', limit: { type: 'number', description: '条数上限，默认 100' } }) },
    run(args) {
      const f = col?.datasetList; if (!f) return need('采集');
      const a = args as { taskId?: unknown; limit?: unknown };
      const query: { taskId?: string; limit?: number } = {};
      if (typeof a.taskId === 'string' && a.taskId.trim()) query.taskId = a.taskId.trim();
      const limit = Number(a.limit);
      if (Number.isFinite(limit) && limit > 0) query.limit = limit;
      // facade 已返回 {count, records}；此处补 items 规范字段（与 stdio 侧同构）
      const out = f(query) as { count: number; records: unknown[] };
      return { ...out, items: out.records };
    },
  });
  reg({
    def: { name: 'zhike_dataset_export', description: '导出采集数据集为 CSV（UTF-8 BOM，RFC 4180；列 = url/captured_at/记录字段并集），落盘 exports/ 并返回文件路径', inputSchema: s('导出采集数据集', { taskId: '任务 id', outPath: '输出路径（可选，默认 exports/dataset-<taskId>-<时间戳>.csv）' }, ['taskId']) },
    run(args) {
      const f = col?.datasetExport; if (!f) return need('采集');
      return coreDatasetExport(args, { exportDir: deps.exportDir, dbDir: path.dirname(deps.dbPath) }, f);
    },
  });
  reg({
    def: { name: 'zhike_trace', description: '全链溯源（回答「这条线索怎么来的」）：leadId（CRM mcp-* 或评论线索 id）/ taskId / datasetId 三选一，串联 线索 ↔ 采集记录(dataset) ↔ 采集任务(task) ↔ 规则版本(rule) ↔ 审计事件(rpa_audit_log)，并判定采集通道（扩展引擎 / RPA·API）', inputSchema: s('全链溯源', { leadId: '线索 id（CRM 线索或评论线索 id，可选）', taskId: '采集任务 id（可选）', datasetId: '采集记录 id（可选）' }) },
    run(args) {
      const f = col?.trace; if (!f) return need('采集');
      const a = args as { leadId?: unknown; taskId?: unknown; datasetId?: unknown };
      const input: { leadId?: string; taskId?: string; datasetId?: string } = {};
      for (const k of ['leadId', 'taskId', 'datasetId'] as const) {
        if (typeof a[k] === 'string' && (a[k] as string).trim()) input[k] = (a[k] as string).trim();
      }
      if (Object.keys(input).length === 0) throw new Error('leadId / taskId / datasetId 三选一，至少提供一个');
      if (Object.keys(input).length > 1) throw new Error('leadId / taskId / datasetId 只能提供一个');
      return f(input);
    },
  });
}
