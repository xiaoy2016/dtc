/**
 * 智客 DTC · 内嵌 MCP HTTP 启动器（V11-T2/T3 客户端装配层）
 *
 * main.ts 只 import + 一行调用（与 comment-rpa/ipc.ts 同款纪律）。
 * 职责：组装真实依赖（facade / captureStore / scheduler / workflow）交给
 * createMcpHttpServer，生命周期 = 客户端生命周期（whenReady 启动 / before-quit 停止）。
 */
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { startClientMcpHttp, type McpHttpServer } from './server';
import { scheduleStore } from '../comment-rpa/schedule-db';
import { createScheduler, type SchedulerHandle } from '../scheduler';
import { createWorkflowExecutor, listDefinitions, getDefinition } from '../workflow';
import { createWorkflowHandlers } from '../workflow/handlers';
import { buildDailyReport, collectDailyReportData } from './report';
import * as facade from '../comment-rpa';
import * as collectFacade from '../collect/facade';

let server: McpHttpServer | null = null;
let scheduler: SchedulerHandle | null = null;

/** 组装域依赖并启动内嵌 MCP HTTP（5177~5186 扫描；端口文件写 userData/mcp-http.json） */
export async function startClientMcp(): Promise<number> {
  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'ops.db');

  // 工作流执行器（v15.2）：handler 装配 facade 既有能力；导出落 userData/exports
  const workflowExecutor = createWorkflowExecutor({
    handlers: createWorkflowHandlers({ exportDir: path.join(userData, 'exports') }) as never,
  });

  server = await startClientMcpHttp({
    dbPath,
    userDataDir: userData,
    exportDir: path.join(userData, 'exports'),
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
    },
    rpa: {
      reviewApprove: (ids) => facade.reviewApprove(ids as string[]),
      reviewIgnore: (ids) => facade.reviewIgnore(ids as string[]),
      youtubeApiCollect: (input) => facade.youtubeApiCollect(input as never),
      youtubeApiKeySet: (key) => facade.youtubeApiKeySet(key as string),
      youtubeApiHasKey: () => facade.youtubeApiHasKey(),
    },
    scheduler: {
      list: () => scheduleStore.list(),
      // 新建/更新：set 内部校验 cron 合法性并重算 next_run_at（非法表达式抛错回传 Agent）
      set: (input: unknown) => {
        const i = input as { id?: string; name: string; kind?: 'rpa-capture' | 'daily-report'; platform?: string | null; accountId?: string | null; cronExpr: string; payload?: Record<string, unknown>; enabled?: boolean };
        return i.id ? scheduleStore.update(i.id, i) : scheduleStore.create(i);
      },
      toggle: (...args: unknown[]) => scheduleStore.setEnabled(args[0] as string, args[1] as boolean),
      runNow: (...args: unknown[]) => scheduler?.runNow(args[0] as string) ?? { triggered: false, reason: '调度器未启动' },
    },
    // 采集域（B3）：本地 Chrome 扩展通道 + 通用采集引擎（桥未连/参数错误给可读错误）
    collect: {
      extStatus: () => collectFacade.extStatus(),
      extToken: () => collectFacade.extToken(),
      extSnapshot: (...args: unknown[]) => collectFacade.extSnapshot((args[0] ?? {}) as { tabId?: number }),
      ruleSet: (...args: unknown[]) => collectFacade.ruleSet(args[0]),
      ruleList: () => collectFacade.ruleList(),
      extTaskRun: (...args: unknown[]) => collectFacade.extTaskRun((args[0] ?? {}) as { ruleId?: string; rule?: unknown; urls?: string[] }),
      taskStatus: (...args: unknown[]) => collectFacade.taskStatus(args[0] as string),
      taskList: (...args: unknown[]) => collectFacade.taskList((args[0] as number) ?? 50),
      taskRetry: (...args: unknown[]) => collectFacade.taskRetry(args[0] as string),
      taskPause: (...args: unknown[]) => collectFacade.taskPause(args[0] as string),
      datasetList: (...args: unknown[]) => collectFacade.datasetList((args[0] ?? {}) as { taskId?: string; limit?: number }),
      datasetExport: (...args: unknown[]) => collectFacade.datasetExport(args[0] as { taskId: string; outPath?: string; exportDir?: string; dbDir?: string }),
    },
    // 工作流域（v15.2）：内置流程主入口 —— run 异步触发（PRD §11.4 不阻塞口径）
    workflow: {
      list: () => listDefinitions().map((d) => ({
        id: d.id, name: d.name, version: d.version, description: d.description,
        inputFields: d.inputFields, outputFields: d.outputFields,
        stepsCount: d.steps.length, skillId: d.skillId, mcpTools: d.mcpTools,
        supportsPause: d.supportsPause, supportsResume: d.supportsResume,
      })),
      get: (...args: unknown[]) => {
        const def = getDefinition(args[0] as string);
        if (!def) throw new Error(`工作流不存在：${String(args[0])}（可用：${listDefinitions().map((w) => w.id).join(', ')}）`);
        return def;
      },
      run: (...args: unknown[]) => {
        const { runId, promise } = workflowExecutor.start(args[0] as string, (args[1] ?? {}) as Record<string, unknown>, { triggeredBy: (args[2] as string) ?? 'mcp' });
        void promise.catch(() => { /* 执行期失败已落库（status=failed），轮询经 status 可见 */ });
        return { success: true, task_id: runId, workflow_id: args[0], status: 'running', message: 'Workflow started（用 workflow_status 轮询、workflow_get_results 取结果）' };
      },
      status: (...args: unknown[]) => {
        const s = workflowExecutor.status(args[0] as string);
        if (!s?.run) throw new Error(`工作流运行不存在：${String(args[0])}`);
        return s;
      },
      results: (...args: unknown[]) => {
        const s = workflowExecutor.status(args[0] as string);
        if (!s?.run) throw new Error(`工作流运行不存在：${String(args[0])}`);
        return { task_id: s.run.id, workflow_id: s.run.workflowId, status: s.run.status, result: s.run.result, steps: s.steps };
      },
      // A-1-5c：复核闸续跑（从检查点 resumeFrom 继续，同一 runId）
      resume: (...args: unknown[]) => {
        const { runId, promise } = workflowExecutor.resume(args[0] as string);
        void promise.catch(() => { /* 执行期失败已落库（status=failed），轮询经 status 可见 */ });
        return { success: true, task_id: runId, status: 'running', message: 'Workflow resumed（用 workflow_status 轮询、workflow_get_results 取结果）' };
      },
      // A-1-6：取消运行（步边界优雅收口为 aborted）
      cancel: (...args: unknown[]) => {
        const ok = workflowExecutor.cancel(args[0] as string);
        if (!ok) throw new Error(`运行不存在或已收口，无法取消：${String(args[0])}`);
        return { success: true, task_id: args[0], status: 'cancelling', message: '取消信号已发出（步边界收口为 aborted）' };
      },
    },
  });
  // 无人值守基座（v14.0）：MCP HTTP 起来后调度循环随客户端生命周期运行。
  // B3：rpa-capture 触发 collect 采集任务（payload { ruleId, urls? } → ensureTask + runTask）
  scheduler = createScheduler({
    startJob: (payload) => collectFacade.schedulerCollect(payload),
    // 日报任务（v14.1.3）：与 zhike_daily_report 工具同口径（聚合 + 落盘 exports/reports/<日期>.md）
    onDailyReport: (payload) => {
      const days = Math.max(1, Math.min(30, Math.round(Number(payload.days) || 1)));
      const d = server!.openDb();
      const data = collectDailyReportData(d, days, Date.now());
      const md = buildDailyReport(data);
      const dir = path.join(userData, 'exports', 'reports');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${data.dateKey}.md`);
      fs.writeFileSync(file, md, 'utf8');
      return { file, dateKey: data.dateKey, days };
    },
  });
  scheduler.start();
  return server.port;
}

/** 停止内嵌 MCP（before-quit 调用） */
export function stopClientMcp(): void {
  server?.stop();
  server = null;
  scheduler?.stop();
  scheduler = null;
}
