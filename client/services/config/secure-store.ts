/**
 * 敏感配置存储 —— 主进程专用，经 Electron safeStorage 加密后落盘。
 *
 * 与 `store.ts`（明文 JSON）分工：
 *   - `store.json`  → 低频非敏感配置（provider / model / 温度 …）
 *   - `secure.json` → API Key 一类敏感项，交 macOS Keychain / Windows DPAPI / Linux libsecret
 *
 * 安全边界：明文只在主进程内存里出现，渲染层经 IPC 只能拿到
 * 「是否已配置 + 掩码预览」，`secureRead` 禁止用于 IPC 返回值。
 */
import { app, safeStorage } from 'electron';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';

const FILE_NAME = 'secure.json';

function filePath(): string {
  return path.join(app.getPath('userData'), FILE_NAME);
}

async function readAll(): Promise<Record<string, string>> {
  try {
    const raw = await fsp.readFile(filePath(), 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * 串行化写操作：secureSet / secureRemove 都是「读全量 → 改 → 写全量」，
 * 并发调用（如 React StrictMode 双触发 effect）会互相覆盖，这里排队执行。
 */
let writeTail: Promise<unknown> = Promise.resolve();

function serialize(task: () => Promise<void>): Promise<void> {
  const run = () => task();
  const next = writeTail.then(run, run);
  writeTail = next.catch(() => undefined);
  return next;
}

/** 原子写入：先写临时文件再 rename，避免崩溃损坏 */
async function writeAll(data: Record<string, string>): Promise<void> {
  const p = filePath();
  await fsp.mkdir(path.dirname(p), { recursive: true });
  // 临时文件名带 pid + 随机后缀：并发写入时不会抢同一个 .tmp 导致 rename 失败
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8');
    await fsp.rename(tmp, p);
  } catch (err) {
    // 清理残留临时文件，避免 userData 目录堆积
    await fsp.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

/** 加密：统一 `enc:<base64>` 前缀；不支持安全存储时抛错，不做明文兜底 */
function encrypt(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前系统不支持安全存储（safeStorage 不可用），无法保存敏感配置');
  }
  return `enc:${safeStorage.encryptString(plain).toString('base64')}`;
}

function decrypt(stored: string): string {
  try {
    if (stored.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    }
    // 兼容早期可能存在的明文落盘，读取后下次保存会自动升级为加密
    if (stored.startsWith('plain:')) {
      return Buffer.from(stored.slice(6), 'base64').toString('utf-8');
    }
    return '';
  } catch {
    return '';
  }
}

/** 掩码预览：保留首 2 位 + 尾 2 位 */
function mask(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return '••••••';
  return `${value.slice(0, 2)}${'•'.repeat(Math.min(8, value.length - 4))}${value.slice(-2)}`;
}

/** 供渲染层查询：只回「是否已配置 + 掩码预览」，永不回传明文 */
export async function secureGet(
  key: string
): Promise<{ configured: boolean; preview: string }> {
  const stored = (await readAll())[key];
  if (!stored) return { configured: false, preview: '' };
  const plain = decrypt(stored);
  if (!plain) return { configured: false, preview: '' };
  return { configured: true, preview: mask(plain) };
}

export function secureSet(key: string, value: string): Promise<void> {
  return serialize(async () => {
    const all = await readAll();
    if (value) all[key] = encrypt(value);
    else delete all[key];
    await writeAll(all);
  });
}

export function secureRemove(key: string): Promise<void> {
  return serialize(async () => {
    const all = await readAll();
    delete all[key];
    await writeAll(all);
  });
}

/** 同步写入（原子：tmp + rename）。仅限同步链路；会绕过异步写队列，慎用。 */
export function secureSetSync(key: string, value: string): void {
  let all: Record<string, string> = {};
  try {
    const raw = fs.readFileSync(filePath(), 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      all = parsed as Record<string, string>;
    }
  } catch {
    /* 首次无文件 */
  }
  if (value) all[key] = encrypt(value);
  else delete all[key];
  const p = filePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf-8');
    fs.renameSync(tmp, p);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
    throw err;
  }
}

/**
 * 主进程内部读取明文。
 * 仅限主进程服务（如 llm 网关）调用，禁止作为 IPC 返回值外传渲染层。
 */
export async function secureRead(key: string): Promise<string> {
  const stored = (await readAll())[key];
  if (!stored) return '';
  return decrypt(stored);
}

/**
 * 主进程内部同步读取明文。
 * 仅限无法异步的同步链路（如 SQLite 迁移前的备份加密，T-07-004/ADR-0015）；
 * 其余场景一律用 secureRead，禁止作为 IPC 返回值外传渲染层。
 */
export function secureReadSync(key: string): string {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath(), 'utf-8');
  } catch {
    return '';
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
    return decrypt((parsed as Record<string, string>)[key] ?? '');
  } catch {
    return '';
  }
}
