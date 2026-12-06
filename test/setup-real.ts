/**
 * 去 mock 化基建（全局 setup，每个测试文件执行一次）：
 * 为当前测试文件分配一个真实 userData 目录并注入 ZHIKE_USER_DATA_DIR——
 * 之后所有 db 模块（connection/comment-rpa/db/schedule-db/run-db/comment-leads/…）
 * 打开的就是生产同款 better-sqlite3 库文件，并跑生产同款 v1→v12 迁移链。
 * 这里没有任何业务替身：唯一的"测试性"是目录位置可配置（真实配置入口，非 mock）。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

const realUserDataDir = mkdtempSync(path.join(os.tmpdir(), 'zhike-real-userdata-'));
process.env.ZHIKE_USER_DATA_DIR = realUserDataDir;

afterAll(() => {
  try { rmSync(realUserDataDir, { recursive: true, force: true }); } catch { /* 打开的库文件留给系统清理 */ }
});
