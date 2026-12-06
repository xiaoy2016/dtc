import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * 单元测试配置
 * - test/b2b/**：数据与账号域用例（accounts/备份/生命周期/审计/线索管线/迁移等；electron mock 在 test/b2b/helpers）
 * - test/ops/**：运营模块用例（v0.3 M3 T8，走 @ 别名指向 frontend/）
 * - test/security/**：注入防护用例（FR-E10，T-E10-002 起）
 * - test/rpa/**：评论采集 RPA 模块用例（纯逻辑：规则引擎/分级/去重/契约/审计/只读红线）
 * - test/workflow/**：工作流引擎用例（v15.0：定义校验/纯执行器/重试与暂停语义）
 * - 默认 node 环境；需要 DOM 的用例在文件头部声明 `// @vitest-environment jsdom`
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../../frontend', import.meta.url)),
    },
  },
  test: {
    include: ['test/b2b/**/*.test.ts', 'test/ops/**/*.test.ts', 'test/security/**/*.test.ts', 'test/rpa/**/*.test.ts', 'test/workflow/**/*.test.ts', 'test/frontend/**/*.test.ts', 'test/mcp/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
    // 去 mock 化基建：每测试文件分配真实 userData 目录（真 better-sqlite3 + 真迁移链），
    // 全部业务模块真实加载，不再 vi.mock 产品代码
    setupFiles: ['./test/setup-real.ts'],
    // db 层引 better-sqlite3 原生模块，vitest 内联加载无需额外配置
  },
});
