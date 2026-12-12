/**
 * IPC 通道常量一致性守卫（client/ipc/channel/*.channel.ts）。
 *
 * 架构纪律：通道字符串只能定义在 channel/ 单一来源，preload.ts 与 handler/*
 * 引用同一常量。这里静态扫描锁两条红线：
 *   ① 常量值唯一、且符合 `domain:action` 命名；
 *   ② 每个常量至少被 preload.ts 或某个 handler 引用（防止死通道 / 双方拼错各自造串）。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

const CHANNEL_DIR = path.join(ROOT, 'client/ipc/channel');
const channelFiles = fs.readdirSync(CHANNEL_DIR).filter((f) => f.endsWith('.channel.ts'));

/** 从一个 channel 文件提取导出常量：export const LEAD_LIST = 'lead:list'; */
function extractConstants(file: string): { name: string; value: string }[] {
  const src = fs.readFileSync(path.join(CHANNEL_DIR, file), 'utf8');
  return [...src.matchAll(/export const ([A-Z0-9_]+) = '([^']+)';/g)].map((m) => ({ name: m[1], value: m[2] }));
}

/** 全仓源码文本（preload + handler，通道的仅有的两个合法消费面） */
function consumerSources(): string[] {
  const preload = fs.readFileSync(path.join(ROOT, 'client/preload.ts'), 'utf8');
  const handlerDir = path.join(ROOT, 'client/ipc/handler');
  const handlers = fs.readdirSync(handlerDir).filter((f) => f.endsWith('.handler.ts'))
    .map((f) => fs.readFileSync(path.join(handlerDir, f), 'utf8'));
  return [preload, ...handlers];
}

describe('IPC 通道常量 · 单一来源与命名', () => {
  it('channel/ 目录存在域文件且全部导出常量', () => {
    expect(channelFiles.length).toBeGreaterThanOrEqual(10);
    for (const f of channelFiles) {
      expect(extractConstants(f).length, `${f} 未提取到任何通道常量`).toBeGreaterThan(0);
    }
  });

  it('通道值全局唯一（不同域不允许撞串）', () => {
    const all = channelFiles.flatMap(extractConstants);
    const values = all.map((c) => c.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it('通道值统一为 `domain:action` 格式（小写域 + 小写驼峰动作）', () => {
    const all = channelFiles.flatMap(extractConstants);
    for (const { name, value } of all) {
      expect(value, `${name} = ${value} 不符合 domain:action 格式`).toMatch(/^[a-z]+[a-zA-Z0-9]*:[a-z][a-zA-Z0-9]*$/);
    }
  });

  it('每个通道常量至少被 preload 或 handler 引用一次（防死通道 / 拼错造串）', () => {
    const sources = consumerSources().join('\n');
    const orphans: string[] = [];
    for (const f of channelFiles) {
      for (const { name } of extractConstants(f)) {
        // 引用形态：裸标识符出现在 import 或调用处（排除定义文件自身）
        const re = new RegExp(`\\b${name}\\b`);
        if (!re.test(sources)) orphans.push(`${f}:${name}`);
      }
    }
    expect(orphans, `未被任何消费方引用的通道：${orphans.join(', ')}`).toEqual([]);
  });

  it('preload 从 channel/ import 常量（禁止散落字面量的架构红线）', () => {
    const preload = fs.readFileSync(path.join(ROOT, 'client/preload.ts'), 'utf8');
    expect(preload).toMatch(/from '\.\/ipc\/channel\/[a-z-]+\.channel'/);
    expect(preload).not.toMatch(/invoke\(\s*'[a-z]+:[a-zA-Z]+'/); // invoke 调用里不允许出现字面量通道串
  });
});
