/**
 * 调度域 MCP 工具（4，v14.0 无人值守基座）—— tools.ts 拆分产物
 *
 * 域服务由 deps.scheduler 注入；注册时缺省跳过（registerDomainTools 分发）。
 */
import type { McpHttpDeps, McpTool } from './shared';
import { s, registrar, need } from './shared';
import { listShape } from '../../../ipc/core/shape';
import { SCHEDULE_KINDS } from '../../../services/scheduler/schedule-db';

/** 注册调度域工具（4） */
export function registerScheduleTools(list: Map<string, McpTool>, deps: McpHttpDeps): void {
  const reg = registrar(list);
  const sched = deps.scheduler;

  // 任务类型清单统一取自 schedule-db（单一事实源；此前本地重复定义已清理）
  reg({
    def: { name: 'zhike_schedule_list', description: '列出全部定时任务（调度）：返回 {items, count}（items=调度数组；旧字段 schedules 兼容一版）。每条含名称/类型/平台/cron/启停状态/上次与下次执行时间', inputSchema: s('无参数') },
    run() {
      const f = sched?.list; if (!f) return need('调度');
      // 域服务返回裸数组（scheduleStore.list），在此包装为契约形状；不修改 service 层避免影响调度器内部调用
      return listShape(f() as unknown[], 'schedules');
    },
  });
  reg({
    def: { name: 'zhike_schedule_set', description: '新增或更新定时任务（参数平铺）：{ id?, name, kind: "rpa-capture"|"daily-report", cronExpr: "分 时 日 月 周", payload? }；rpa-capture 的 payload={ ruleId, urls? }。旧包装 {input:{...}} 兼容一版，v18 移除', inputSchema: s('新增/更新定时任务', {
      id: '调度 id（可选，带 id 为更新）',
      name: '任务名称（必填）',
      kind: { type: 'string', enum: SCHEDULE_KINDS, description: 'rpa-capture 采集 / daily-report 日报' },
      cronExpr: 'cron 表达式「分 时 日 月 周」（必填，如 "0 9 * * *"）',
      payload: { type: 'object', description: '任务载荷（rpa-capture: {ruleId, urls?}）' },
    }, ['name', 'cronExpr']) },
    run(args) {
      const f = sched?.set; if (!f) return need('调度');
      // v17.1：平铺为规范形状；旧 {input:{...}} 解包兼容一个版本（v18 移除）。
      // 判据：顶层无 name 时才解包，避免 Agent 同时传两种形状时静默丢数据。
      const a = args as Record<string, unknown>;
      const input = (a.input && !a.name ? a.input : a) as { id?: string; name?: string; kind?: string; cronExpr?: string; payload?: Record<string, unknown> };
      if (!input?.name || !input.cronExpr) throw new Error('缺少必填参数：name 与 cronExpr（如 "0 9 * * *"）');
      if (input.kind && !(SCHEDULE_KINDS as readonly string[]).includes(input.kind)) {
        throw new Error(`kind 仅允许：${SCHEDULE_KINDS.join(' / ')}`);
      }
      return f(input);
    },
  });
  reg({
    def: { name: 'zhike_schedule_toggle', description: '启用/停用定时任务（enabled: true|false；恢复启用后由调度器自动补算下次执行时间）', inputSchema: s('启停定时任务', { id: '调度 id', enabled: 'true|false' }, ['id', 'enabled']) },
    run(args) {
      const f = sched?.toggle; if (!f) return need('调度');
      const { id, enabled } = args as { id?: string; enabled?: boolean };
      if (!id || typeof enabled !== 'boolean') throw new Error('缺少必填参数：id 与 enabled(boolean)');
      return f(id, enabled);
    },
  });
  reg({
    def: { name: 'zhike_schedule_run_now', description: '立即执行一次指定定时任务（不等 cron 到点；计入 last_run_at 并重算下次执行时间）', inputSchema: s('立即执行定时任务', { id: '调度 id' }, ['id']) },
    run(args) {
      const f = sched?.runNow; if (!f) return need('调度');
      const id = (args as { id?: string }).id;
      if (!id) throw new Error('缺少必填参数：id');
      return f(id);
    },
  });
}
