import { defineConfig } from 'vitest/config';

/**
 * B2B V3 测试配置（T-00-015/016）
 * - 仅扫描 test/b2b/**，不影响其他目录
 * - 默认 node 环境；需要 DOM 的用例在文件头部声明 `// @vitest-environment jsdom`
 */
export default defineConfig({
  test: {
    include: ['test/b2b/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
    // b2b.ts 引 better-sqlite3 原生模块，vitest 内联加载无需额外配置
  },
});
