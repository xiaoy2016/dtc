import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * 单元测试配置（2026-12-12 重建：四测试域）
 * - test/mcp/**：MCP 三层守卫 —— JSON-RPC 协议层 / HTTP 传输层 / 工具面（tool-parity，真库往返）
 * - test/ipc/**：IPC 校验器边界 + 通道常量单一来源守卫
 * - test/skill/**：Skill 资产完整性（frontmatter / 链接 / 脚本语法）+ Skill↔MCP 工具契约
 * - test/plugin/**：插件契约 —— MV3 manifest / 翻页守卫纯逻辑 / background.js 静态契约
 * - 旧 glob：test/ops、test/rpa、test/workflow（2026-12 重构中删除，待按新架构重建）
 * - 默认 node 环境；需要 DOM 的用例在文件头部声明 `// @vitest-environment jsdom`
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../../frontend', import.meta.url)),
    },
  },
  test: {
    include: [
      'test/mcp/**/*.test.ts',
      'test/ipc/**/*.test.ts',
      'test/skill/**/*.test.ts',
      'test/plugin/**/*.test.ts',
    ],
    environment: 'node',
    testTimeout: 15_000,
    // 去 mock 化基建：每测试文件分配真实 userData 目录（真 better-sqlite3 + 真迁移链），
    // 全部业务模块真实加载，不再 vi.mock 产品代码
    setupFiles: ['./test/setup-real.ts'],
    // db 层引 better-sqlite3 原生模块，vitest 内联加载无需额外配置
  },
});
