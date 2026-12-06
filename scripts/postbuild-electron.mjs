import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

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
