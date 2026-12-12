# zhike-leads · 智客 DTC 全域能力 Skill（对接智客 DTC）

WorkBuddy 通过本 Skill + zhike-dtc MCP（48 个 `zhike_*` 工具 × 8 能力域：CRM 线索 / 评论线索 / 社媒采集 / 飞轮闭环 / 定时调度 / 统计分析 / 导出 / 系统诊断）驱动智客 DTC 全链路——从社媒评论挖掘获客、飞轮复利闭环，到无人值守调度、统计与导出。能力地图与各域 SOP 见 [SKILL.md](SKILL.md)。

## 一、激活三步（一次性）

1. **信任连接器**：WorkBuddy 左下角「+」→ 连接器管理 → 找到 `zhike-dtc` → 点击「信任」；
2. **重开会话**：MCP 配置（`~/.workbuddy/mcp.json`）在会话启动时加载，信任后重开生效；
3. **冒烟自检**：终端跑 `node skills/scripts/mcp-http-smoke.mjs`，输出 `3/3 PASS` 即通（mcp-smoke.mjs 已随 stdio 退役）。

## 二、故障排查

| 现象 | 原因 | 处置 |
|---|---|---|
| 冒烟 S1 失败（握手无响应） | 未信任 / node 不在 PATH | 重做第 1 步；`node --version` 应 ≥22 |
| 冒烟 S3 连库失败 | ops.db 未生成（应用未启动过）或路径移动 | 启动一次智客 DTC；或 `export ZHIKE_DB_PATH=<ops.db 路径>` |
| 查询结果全空 | 库刚初始化无数据 | `node scripts/seed-demo.mjs --apply` 注入演示数据（幂等，均带「演示·」前缀） |
| 智客 DTC 项目被移动 | 脚本按固定路径找项目 | `export ZHIKE_PROJECT_ROOT=<项目根>` |

## 三、脚本清单

| 脚本 | 用途 |
|---|---|
| `mcp-smoke.mjs` | 4 步诊断：握手 / 工具清单 / 连库 / 数据可查（即 doctor） |
| `seed-demo.mjs` | 演示数据种子（dry-run 默认，`--apply` 落库，幂等） |
| `daily-report.mjs` | 获客日报（MCP 取数 → Markdown，见 W4-T3） |
| `zhike-app.sh` | 智客 DTC 应用生命周期（status/dev/build/smoke） |

## 四、数据边界

- 演示数据全部带「演示·」前缀 / `demo-` 键前缀，可整批识别清理；
- MCP 写入口径与主程序一致（WAL / CHECK 约束），不要绕过工具直写业务约束列。
