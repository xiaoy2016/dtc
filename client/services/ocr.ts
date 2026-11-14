import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { app } from 'electron';
import type { OcrResult } from '../shared/contract';

const execFileAsync = promisify(execFile);

/**
 * 本地系统 OCR（macOS Vision 框架）：
 * - 零依赖、零密钥、完全离线，中文识别准确率高
 * - 二进制由 scripts/postbuild-electron.mjs 在构建时用 swiftc 编译
 */

function ocrBinPath(): string {
  if (app.isPackaged) {
    // electron-builder 配置了 asarUnpack，二进制在 asar 外
    return path.join(
      process.resourcesPath,
      'app.asar.unpacked/output/dist-electron/bin/ocr-macos'
    );
  }
  return path.join(__dirname, '../bin/ocr-macos');
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function ocrIsAvailable(): Promise<{
  available: boolean;
  reason?: string;
}> {
  if (process.platform !== 'darwin') {
    return {
      available: false,
      reason: '系统 OCR 当前仅支持 macOS，Windows 支持规划中',
    };
  }
  const bin = ocrBinPath();
  if (!(await fileExists(bin))) {
    return {
      available: false,
      reason: 'OCR 组件未编译：请先安装 Xcode Command Line Tools（xcode-select --install）后重新运行 npm run build:electron',
    };
  }
  return { available: true };
}

export async function ocrRecognize(base64: string): Promise<OcrResult> {
  const probe = await ocrIsAvailable();
  if (!probe.available) throw new Error(probe.reason);

  // 落盘到 userData/captures，保留原图便于人工回溯核对
  const dir = path.join(app.getPath('userData'), 'captures');
  await fsp.mkdir(dir, { recursive: true });
  const imagePath = path.join(
    dir,
    `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`
  );
  await fsp.writeFile(imagePath, Buffer.from(base64, 'base64'));

  try {
    const { stdout } = await execFileAsync(ocrBinPath(), [imagePath], {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as OcrResult;
    return { ...parsed, imagePath };
  } catch (e) {
    const err = e as { stderr?: string; message?: string };
    const msg = String(err.stderr || err.message || '')
      .split('\n')
      .filter(Boolean)
      .pop();
    throw new Error(`OCR 识别失败：${msg ?? '未知错误'}`);
  }
}
