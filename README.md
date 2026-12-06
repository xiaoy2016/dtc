# 智客 DTC

面向经销商的通用 DTC 客户运营管理平台。以 CRM 为内核，覆盖线上获客、线索跟进、服务追踪、LTC 转化的全链路，Electron 桌面应用。

## 功能模块

| 模块 | 说明 |
| --- | --- |
| 线上运营 | Agent 面板为默认主界面（对话区 + 快捷指令），PDCA 页面（内容规划/排期/工单/复盘）降级为工具视图，含 AI 周复盘 |
| 智能获客 | 截图 → 本地 OCR（系统级）→ AI 意向分析 → 线索池，支持粘贴/拖拽批量导入 |
| 线索管理 | 线索录入、搜索筛选、跟进记录、分级评估、状态流转、派发工单 |
| 服务追踪 | 7 类工单看板（跟进 / 预约 / 接待 / 量尺 / 设计 / 需求确认 / 运营执行） |
| LTC 转化 | 合同管理、状态更新、CDS 交付同步 |
| 设置 | AI 模型配置（DeepSeek / OpenAI / 自定义 OpenAI 兼容）、本地 OCR 状态 |

## 开发

```bash
npm install
npm run dev        # Electron 桌面端（vite 渲染层 5199 + 主进程热启）
npm run dev:web    # 纯浏览器模式，仅渲染层
```

## 构建

```bash
npm run build      # 编译主进程并打包渲染层到 dist/
npm run dist:mac   # 打包 macOS 安装包
npm run dist:win   # 打包 Windows 安装包
```

## 目录结构

```
client/             主进程、preload、IPC 契约与主进程服务（LLM / OCR / 持久化）
frontend/
  components/       业务组件（线上运营 online-ops 子模块 / 线索 / 服务追踪 / LTC）
  features/         智能获客工作台、设置页
  store/            zustand 状态管理（settings / capture / online-ops），持久化到主进程
  services/         渲染层 AI 服务（LLM 调用 / 截图分析 / 运营复盘）
  lib/              桥接与工具函数
  types.ts          业务数据类型
docs/
  工作流/         开发流程入口：00-总纲（唯一工作流）/ 01-架构现状 / 02-版本路线图 / 03-任务拆分 / 21-进度台账（断点）
  spec/           阶段产物：需求/设计小文档
.trae/
  skills/zhike-dtc/  Agent 操作手册（MCP 工具清单 / schema / 应用生命周期脚本）
  documents/         历史重构计划（mining / b2b 删除 / 结构重组）
test/
  rpa/              评论采集 RPA 纯逻辑回归测试（规则引擎/去重/脚本契约/审计/解析脚本）
  b2b/ ops/         历史域用例（npm test，按 vitest.config.ts include 恢复）
```

> 历史版本文档（v0.1/v0.2）不落盘归档，由 git 历史追溯。

## 技术特性

- **本地系统 OCR**：macOS Vision 框架，零依赖零密钥，中文识别准确率高，完全离线
- **AI 获客**：截图 → OCR → DeepSeek 意向分析，输出结构化线索与建议话术
- **单一数据源**：线上运营以排期 store 为事实来源，发布即驱动规划进度/监控/分析
- **配置安全**：API Key 经主进程转发，不落渲染层请求

## 说明

- AI 能力默认适配建材家居/家装行业（装修意向识别），可通过调整 prompt 适配其他经销行业
- 业务数据为演示种子，接入真实后端时替换对应数据源即可
