/**
 * IPC · 全接口冒烟（all-channels smoke）。
 *
 * 两个层面把 IPC 接口面全部过一遍：
 *   A. 全部校验器冒烟：validator/ 目录每个 validate* 导出，用 {} / undefined /
 *      null 三种边界入参实调——判据：返回对象 或 抛 AppError(IPC_INVALID_ARG)，
 *      绝不允许裸 TypeError / 未捕获崩溃（边界闸门不许漏）。
 *   B. 全通道接线冒烟：channel/ 常量 ↔ handler 注册 ↔ preload 调用三方对齐——
 *      每个 handler 文件 import 的通道常量必须全部出现在 ipcMain.handle(...)；
 *      preload.ts import 的通道常量必须全部出现在 invoke(...)；
 *      registry.ts 必须注册全部 handler。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const VALIDATOR_DIR = path.join(ROOT, 'client/ipc/validator');
const CHANNEL_DIR = path.join(ROOT, 'client/ipc/channel');
const HANDLER_DIR = path.join(ROOT, 'client/ipc/handler');

/* ---------------- A. 全部校验器冒烟 ---------------- */

describe('IPC 校验器全量冒烟（validator/* 每个 validate* 导出 × 3 种边界入参）', () => {
  const validatorFiles = fs.readdirSync(VALIDATOR_DIR).filter((f) => f.endsWith('.validator.ts'));
  it('校验器文件非空（≥10 个域）', () => {
    expect(validatorFiles.length).toBeGreaterThanOrEqual(10);
  });

  it.each(validatorFiles)('%s：全部 validate* 导出边界实调', async (file) => {
    const mod = (await import(`../../client/ipc/validator/${file}`)) as Record<string, unknown>;
    const validators = Object.entries(mod).filter(([k, v]) => k.startsWith('validate') && typeof v === 'function');
    expect(validators.length, `${file} 未发现 validate* 导出`).toBeGreaterThan(0);

    const failures: string[] = [];
    for (const [name, fn] of validators) {
      for (const bad of [{}, undefined, null]) {
        try {
          const out = (fn as (a: unknown) => unknown)(bad);
          if (out === undefined || out === null) failures.push(`${name}(${JSON.stringify(bad)}) 返回 ${out}（应返回形状对象）`);
        } catch (e) {
          const code = (e as { code?: unknown })?.code;
          if (code !== 'IPC_INVALID_ARG') {
            failures.push(`${name}(${JSON.stringify(bad)}) 抛非边界错误：${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
    }
    expect(failures, `${file} 边界冒烟失败：\n${failures.join('\n')}`).toEqual([]);
  });
});

/* ---------------- B. 全通道接线冒烟 ---------------- */

/** 从 TS 文件提取 from '…channel…' import 的常量名（任意路径形态、含多行花括号） */
function importedChannels(src: string): string[] {
  const names: string[] = [];
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'[^']*\/channel\/[^']*'/g)) {
    for (const part of m[1].split(',')) {
      const id = part.trim().split(/\s+as\s+/)[0].trim();
      if (/^[A-Z0-9_]+$/.test(id)) names.push(id);
    }
  }
  return names;
}

describe('IPC 全通道接线冒烟（channel ↔ handler ↔ preload 三方对齐）', () => {
  it('每个 handler 文件：import 的通道常量全部被 ipcMain.handle 注册（无死 import）', () => {
    const failures: string[] = [];
    for (const f of fs.readdirSync(HANDLER_DIR).filter((x) => x.endsWith('.handler.ts'))) {
      const src = fs.readFileSync(path.join(HANDLER_DIR, f), 'utf8');
      const imported = importedChannels(src);
      for (const ch of imported) {
        // 匹配 ipcMain.handle / target.handle（log 域用可注入 ipcMain，测试假句柄同形状）
        const wired = new RegExp(`\\.handle\\(\\s*${ch}\\b`).test(src);
        if (!wired) failures.push(`${f}: ${ch} 被 import 但未 .handle 注册`);
      }
    }
    expect(failures, `死 import 通道：\n${failures.join('\n')}`).toEqual([]);
  });

  it('每个 handler 文件：ipcMain.handle 注册的常量全部被 import（无凭空造串）', () => {
    const failures: string[] = [];
    for (const f of fs.readdirSync(HANDLER_DIR).filter((x) => x.endsWith('.handler.ts'))) {
      const src = fs.readFileSync(path.join(HANDLER_DIR, f), 'utf8');
      const imported = new Set(importedChannels(src));
      for (const m of src.matchAll(/\.handle\(\s*([A-Z0-9_]+)\b/g)) {
        if (!imported.has(m[1])) failures.push(`${f}: ${m[1]} 被 handle 但未从 channel/ import（违反单一来源）`);
      }
    }
    expect(failures, `未从单一来源 import 的通道：\n${failures.join('\n')}`).toEqual([]);
  });

  it('preload.ts：import 的通道常量全部被 invoke 调用（无死桥方法）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'client/preload.ts'), 'utf8');
    const imported = importedChannels(src);
    expect(imported.length, 'preload 应 import 大量通道常量').toBeGreaterThan(30);
    const failures = imported.filter((ch) => !new RegExp(`invoke\\(\\s*${ch}\\b`).test(src));
    expect(failures, `preload 死通道（import 未 invoke）：${failures.join(', ')}`).toEqual([]);
  });

  it('registry.ts：注册全部 handler 文件的入口函数', () => {
    const registry = fs.readFileSync(path.join(ROOT, 'client/ipc/registry.ts'), 'utf8');
    const handlerFiles = fs.readdirSync(HANDLER_DIR).filter((x) => x.endsWith('.handler.ts'));
    const failures: string[] = [];
    for (const f of handlerFiles) {
      // 约定：register<Xxx>Handler；文件名 leads.handler.ts → registerLeadsHandler
      const stem = f.replace('.handler.ts', ''); // comment-leads → commentLeads
      const fn = `register${stem.split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join('')}Handler`;
      if (!new RegExp(`\\b${fn}\\b`).test(registry)) failures.push(`${f}: registry.ts 缺 ${fn}() 调用`);
    }
    expect(failures, `registry 未接线的 handler：${failures.join(', ')}`).toEqual([]);
  });
});
