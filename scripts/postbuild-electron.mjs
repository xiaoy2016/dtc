import { writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

// 项目根 package.json 声明了 "type": "module"，
// 而 Electron 主进程/preload 被编译为 CommonJS，
// 因此在产物目录补一个 package.json 覆盖模块类型。
const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'output/dist-electron');

await mkdir(outDir, { recursive: true });
await writeFile(
  path.join(outDir, 'package.json'),
  JSON.stringify({ name: 'dtc-electron', type: 'commonjs' }, null, 2),
  'utf-8'
);
console.log('[postbuild] output/dist-electron/package.json -> commonjs');

/* ------------------------------------------------------------------ */
/* 编译本地 OCR 工具（macOS Vision，零依赖零密钥）                       */
/* ------------------------------------------------------------------ */

async function buildOcrTool() {
  if (process.platform !== 'darwin') {
    console.warn('[postbuild] 非 macOS 平台，跳过 OCR 工具编译');
    return;
  }
  const src = path.join(root, 'scripts/ocr-macos.swift');
  if (!existsSync(src)) {
    console.warn('[postbuild] 未找到 scripts/ocr-macos.swift，跳过');
    return;
  }
  const binDir = path.join(outDir, 'bin');
  const bin = path.join(binDir, 'ocr-macos');

  // 缓存：源文件未变则跳过编译
  const needBuild = !existsSync(bin) || statSync(src).mtimeMs > statSync(bin).mtimeMs;
  if (!needBuild) {
    console.log('[postbuild] OCR 工具已是最新（缓存命中）');
    return;
  }

  try {
    await mkdir(binDir, { recursive: true });
    await execFileAsync('swiftc', ['-O', '-o', bin, src], { timeout: 180_000 });
    console.log('[postbuild] OCR 工具编译完成 ->', path.relative(root, bin));
  } catch (e) {
    const msg = String(e.stderr || e.message || '').split('\n')[0];
    console.warn('[postbuild] Swift 编译失败，截图 OCR 将不可用：', msg);
    console.warn('[postbuild] 请安装 Xcode Command Line Tools: xcode-select --install');
  }
}

await buildOcrTool();
