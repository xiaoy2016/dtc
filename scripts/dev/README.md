# scripts/dev · 开发调试脚本

> 一次性/调试用途，不参与构建与测试。正式脚本（构建/打包/状态引擎）在 `scripts/` 顶层，被 `package.json` 引用的不要移动。

| 脚本 | 用途 |
|---|---|
| `bridge-live.ts` + `run-bridge-live.mjs` | 采集管线实跑（vite SSR 直驱客户端服务层；`Q` 环境变量传搜索词） |
| `bridge-diag.ts` | 浏览器桥诊断（端口/扩展连接/版本探针） |
| `probe-comments.ts` / `probe-dom.ts` | DOM 探针（验证选择器是否命中目标站结构） |
| `mcp-call.mjs` | 手动调 MCP 工具（stdio 直连） |
| `backfill-strategies.mjs` | 一次性回填：存量线索生成跟进策略 |

用法示例：`Q="freeze dryer" node scripts/dev/run-bridge-live.mjs`
