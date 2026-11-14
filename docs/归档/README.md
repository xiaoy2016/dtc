# 智客 DTC · 历史文档归档

> 本目录是 **已完结版本与历史批次文档的快照**，仅作追溯用途，不再更新。
> 活跃文档见 [docs/需求文档](../需求文档/README.md)；测试文档见 [docs/测试文档](../测试文档/README.md)。

## 归档范围

| 归档目录/文件 | 内容 | 原路径 |
| --- | --- | --- |
| [plan/](plan/) | 开发规划总览 + 01~07 各模块规划（含投放贯通与看板真数据） | `dev/doc/plan/` |
| [adr/](adr/) | 架构决策记录（0001 架构契约基线；后续 ADR 自 0002 起在需求文档续编） | `dev/doc/adr/` |
| [prompts/](prompts/) | AI 开发工作流提示词（BOOT / run / modules / shared） | `dev/doc/prompts/` |
| [modules/](modules/) | M01~M09 模块详细设计（看板 / 渠道配置 / 线上运营 / 投放中心 / 智能获客 / 线索 / 服务追踪 / LTC / 设置） | `dev/doc2/` |
| [release-pipeline/](release-pipeline/) | P00~P05 投放中心发布编排（渠道操作层 / 主进程适配 / 多渠道发布 / 回写 / 收口） | `dev/doc3/` |
| [mining-engine/](mining-engine/) | A00~A04 自动挖掘引擎（契约数据模型 / 自动挖掘 / 自动建联 / 执行工作台 / 收口） | `dev/doc4/` |
| [acquisition-desk/](acquisition-desk/) | 获客执行台设计结论与任务总清单（v1.0/v1.1） | `dev/doc5/` |
| [b2b-research/](b2b-research/) | B2B 获客复盘与 V3 自主浏览引擎规划 + 获客链路审计 HTML | `dev/doc6/`、`dev/b2b-acquisition-audit.html` |
| [marketing/](marketing/) | 知识卡片规划及卡片素材 | `marketing/` |
| [PRD-v0.2.html](PRD-v0.2.html) | v0.2 历史版 PRD（已被需求文档内 v0.3 取代） | `docs/需求文档/` |
| [测试文档/](测试文档/) | 各模块旧版测试规划（获客执行台 v1.0/v2.0） | `docs/测试文档/` |

## 备注

- `test/b2b/`、`test/ops/` 为 vitest 测试代码（见 `client/build/vitest.config.ts`），随代码维护，不在归档范围内。
- 源码注释中的 `doc4` / `doc5` 等字样指本文档（如「doc5 功能 2」→ [acquisition-desk/](acquisition-desk/) 内文档）。
- `dev/doc7/`、`test/底座/`、`dev/doc/test/` 为空目录，已删除。
- 各模块现行缺陷追踪表与最新测试规划在 [docs/测试文档](../测试文档/README.md) 维护，不归档。
