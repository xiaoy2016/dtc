/**
 * 智客 DTC · 内嵌 MCP HTTP 启动器（V11-T2/T3 客户端装配层）—— Electron 运行时（runtime 层）。
 *
 * main.ts 只 import + 一行调用（启动序列旁路服务，失败不阻塞本地使用）。
 * 职责：组装真实依赖（scheduler / collect facade）交给 server/index 的 startClientMcpHttp，
 * 生命周期 = 客户端生命周期（whenReady 启动 / before-quit 停止）。
 * 三层协议实现（http/jsonrpc/registry）不感知 Electron，可独立测试；本文件是唯一 Electron 胶水。
 */
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { startClientMcpHttp, type McpHttpServer } from './index';
import { scheduleStore } from '../../services/scheduler/schedule-db';
import { createScheduler, type SchedulerHandle } from '../../services/scheduler';
import { buildDailyReport, collectDailyReportData } from '../../services/daily-report';
import * as collectFacade from '../../services/collect/facade';

let server: McpHttpServer | null = null;
let scheduler: SchedulerHandle | null = null;

/** 组装域依赖并启动内嵌 MCP HTTP（5177~5186 扫描；端口文件写 userData/mcp-http.json） */
export async function startClientMcp(): Promise<number> {
  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'ops.db');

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
      extSnapshot: (...args: unknown[]) => collectFacade.extSnapshot((args[0] ?? {}) as { tabId?: number }),
      extTabs: () => collectFacade.extTabs(),
      extOpen: (...args: unknown[]) => collectFacade.extOpen(args[0] as string),
      extClose: (...args: unknown[]) => collectFacade.extClose(args[0] as number),
      ruleSet: (...args: unknown[]) => collectFacade.ruleSet(args[0]),
      ruleList: () => collectFacade.ruleList(),
      extTaskRun: (...args: unknown[]) => collectFacade.extTaskRun((args[0] ?? {}) as { ruleId?: string; rule?: unknown; urls?: string[] }),
      taskStatus: (...args: unknown[]) => collectFacade.taskStatus(args[0] as string),
      taskList: (...args: unknown[]) => collectFacade.taskList((args[0] as number) ?? 50),
      taskRetry: (...args: unknown[]) => collectFacade.taskRetry(args[0] as string),
      taskPause: (...args: unknown[]) => collectFacade.taskPause(args[0] as string),
      datasetList: (...args: unknown[]) => collectFacade.datasetList((args[0] ?? {}) as { taskId?: string; limit?: number }),
      datasetExport: (...args: unknown[]) => collectFacade.datasetExport(args[0] as { taskId: string; outPath?: string; exportDir?: string; dbDir?: string }),
      trace: (...args: unknown[]) => collectFacade.trace((args[0] ?? {}) as { leadId?: string; taskId?: string; datasetId?: string }),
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

/** 调度器 runNow 注入（ipc/registry → schedule:runNow 通道用；未启动时给可读结果） */
export function schedulerRunNow(id: string): unknown {
  return scheduler?.runNow(id) ?? { triggered: false, reason: '调度器未启动' };
}
