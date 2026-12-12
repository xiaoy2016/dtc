/**
 * IPC Handler · 导出域：export:*。
 * 线索 CSV 导出；唯一实现在 services/leads-csv.ts，形状适配收口 ipc/core/stats.core.ts
 * （MCP zhike_export_leads_csv 共用；目录注入 userData/exports 口径）。
 */
import path from 'node:path';
import { app, ipcMain } from 'electron';
import { EXPORT_LEADS_CSV } from '../channel/export.channel';
import { guard, withTimeout } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { coreExportLeadsCsv } from '../core/stats.core';

export function registerExportHandler(): void {
  /** 导出全部未合并 CRM 线索为 CSV（UTF-8 BOM；返回 {file, count, bytes}，outPath 可覆盖；大数据量可能较久，超时 60s） */
  ipcMain.handle(EXPORT_LEADS_CSV, withChannelLog(EXPORT_LEADS_CSV, guard(withTimeout(60_000, (_e, args) =>
    coreExportLeadsCsv((args ?? {}) as Record<string, unknown>, path.join(app.getPath('userData'), 'exports'))))));
}
