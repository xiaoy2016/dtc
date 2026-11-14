/**
 * 单元测试运行器：esbuild 打包 TS 用例（纯逻辑模块）→ node 执行
 * 用法：node docs/测试文档/渠道投放/run-unit-tests.mjs
 * 说明：esbuild 未提升到顶层依赖，从 vite 的内嵌依赖解析。
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, '..', '..');
const outfile = join(here, '.unit-tests.bundle.cjs');

// 从 vite 的依赖树解析 esbuild（项目未在顶层声明 esbuild）
const viteRequire = createRequire(join(projectRoot, 'node_modules', 'vite', 'package.json'));
const { build } = viteRequire('esbuild');

await build({
  entryPoints: [join(here, 'unit-tests.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
  logLevel: 'silent',
  external: ['electron'],
});

const r = spawnSync(process.execPath, [outfile], { encoding: 'utf8' });
console.log(r.stdout ?? '');
if (r.stderr) console.error(r.stderr);
try { rmSync(outfile); } catch {}
process.exit(r.status ?? 1);
