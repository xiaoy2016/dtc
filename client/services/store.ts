import { app } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/**
 * 极简 JSON 键值持久化：单文件 + 内存缓存 + 防抖落盘。
 * 数据落在 userData/store.json，卸载应用时随用户数据一起清理。
 */
class JsonStore {
  private file: string;
  private cache: Record<string, Json> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(fileName = 'store.json') {
    this.file = path.join(app.getPath('userData'), fileName);
  }

  private async load(): Promise<Record<string, Json>> {
    if (this.cache) return this.cache;
    try {
      const raw = await fsp.readFile(this.file, 'utf-8');
      this.cache = JSON.parse(raw) as Record<string, Json>;
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  private scheduleFlush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, 200);
  }

  /** 原子写入：先写临时文件再 rename，避免崩溃导致数据损坏 */
  async flush(): Promise<void> {
    const data = this.cache ?? {};
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8');
    await fsp.rename(tmp, this.file);
  }

  async get<T>(key: string): Promise<T | null> {
    const db = await this.load();
    return (db[key] as T) ?? null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    const db = await this.load();
    db[key] = value as Json;
    this.scheduleFlush();
  }

  async remove(key: string): Promise<void> {
    const db = await this.load();
    delete db[key];
    this.scheduleFlush();
  }

  async keys(): Promise<string[]> {
    const db = await this.load();
    return Object.keys(db);
  }

  async clear(): Promise<void> {
    this.cache = {};
    this.scheduleFlush();
  }

  /** 支持直接读写文件（导入 / 导出备份用） */
  get filePath(): string {
    return this.file;
  }
}

export const store = new JsonStore();
export { fs, fsp };
