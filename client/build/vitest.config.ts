import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * 单元测试配置
 * - test/b2b/**：B2B V3 用例（T-00-015/016）
 * - test/mining/**：获客采集域用例（T-AC-002 起，electron mock 复用 test/b2b/helpers）
 * - test/ops/**：运营模块用例（v0.3 M3 T8，走 @ 别名指向 frontend/）
 * - test/security/**：注入防护用例（FR-E10，T-E10-002 起）
 * - 默认 node 环境；需要 DOM 的用例在文件头部声明 `// @vitest-environment jsdom`
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../../frontend', import.meta.url)),
    },
  },
  test: {
    include: ['test/b2b/**/*.test.ts', 'test/mining/**/*.test.ts', 'test/ops/**/*.test.ts', 'test/security/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
    // b2b.ts 引 better-sqlite3 原生模块，vitest 内联加载无需额外配置
  },
});
