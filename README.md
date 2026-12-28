# 智客 DTC

面向经销商的通用 DTC 客户运营管理平台。以 CRM 为内核，覆盖线上获客、线索跟进、服务追踪、LTC 转化的全链路，Electron 桌面应用。

## 功能模块

> 客户端仅保留 4 个执行型 Tab（v11 决策，v20 复核）；AI 助手与设置页已移交 WorkBuddy（经 MCP 操控），采集账号使用用户本机 Chrome 登录态。

| 模块 | 说明 |
| --- | --- |
| 执行台（默认落地页） | 采集任务与记录、行动任务面板、统计卡、执行链溯源抽屉；数据每 3~5 秒刷新 |
| 线索管理 | 线索/评论线索列表与详情、跟进策略卡（意向分级 + 分步骤话术 + 执行态）、跟进记录、状态流转、派发工单 |
| 服务追踪 | 工单看板与处理过程 |
| LTC 转化 | 合同管理与转化结果 |
| WorkBuddy 侧（非客户端页面） | Skill 驱动飞轮：采集 → 快照留痕 → 转化判断 → 线索+话术策略 → 行动任务 → 经验回流；线索支持粘贴/拖拽导入 |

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
client/             主进程、preload、IPC 契约与主进程服务（采集 / MCP HTTP / 桥 / 持久化）
frontend/
  components/       业务组件（ops-console 执行台 / 线索 / 服务追踪 / LTC / layout / ui）
  store/            zustand 状态管理（leads / tickets / contracts / ops-agent / notifications / settings）
  services/         渲染层服务
  lib/              桥接与工具函数
  types.ts          业务数据类型
packages/
  collect/          采集引擎（规则契约 / 去重 / 断点）
  mcp/bridge/       bridge.mjs（宿主拉起的 stdio 转发进程；唯一 MCP server 实现在 client/mcp/server）（stdio ⇄ HTTP 纯协议桥；stdio 独立实现已退役，业务唯一实现在 client/ipc/core + services/sqlite）
  comment-rpa/      纯逻辑与类型（审计模型 / cron / 去重 / 端口契约；旧 RPA 执行链已删）
docs/                       只有三个业务目录：common / v1 / v2
  文档导航.md              ← 唯一文档入口（在 common/ 下，按「我要做什么」找文档）
  common/                  公共文档（跨版本，44 份）
    00-总纲 / 01-架构 / 02-路线图 / 03-任务看板 / 21-进度台账（唯一进度源）
    22-下一步规划-二叉树递归分解.md   历史快照（二叉树方法，已被多叉树取代）
    使用/运维类：用户使用手册 / 配置参考 / 安全与隐私 / 部署运维 / 故障排查 / 测试策略
    规范类：架构决策记录 / 术语表 / 数据模型 / schema.sql / MCP工具清单 / 缺陷清单
    spec/   阶段产物：需求/设计小文档（v17.1~v18.1）
    测试/   实测记录   archive/ 归档  参考/ 外部 PRD
  v1/                      当前轮次（6 份）：多叉树需求→任务 README + 01~05
  v2/                      下一轮规划草案
  .wf/                     哈希链账本 + 密钥（隐藏，不提交）
test/
  mcp/ ops/         MCP 工具面守卫、飞轮回填、HTTP 工具测试
skills/           ← 唯一 Skill 权威源（原 ~/.workbuddy/skills 已迁入，WorkBuddy 侧不再保留）
  SKILL.md + references/（含 collect-sop / tools / schema / 数据源 / 转化口径）+ scripts/
```

> 历史版本文档（v0.1/v0.2）不落盘归档，由 git 历史追溯。

## 架构与任务执行时序

本平台有两个"执行者"：**智客客户端（DTC）**负责采集、存储、打标；**WorkBuddy（外部 AI Agent）**通过 Skill + MCP 读取采集内容、分析成线索、生成跟进策略与行动任务。数据不出本机。

### 全景：三条通道

```mermaid
flowchart TB
    WB["WorkBuddy<br/>外部 AI Agent"]
    SK["Skill: zhike-leads<br/>操作手册 + 数据源/判断口径"]
    BR["bridge.mjs<br/>stdio ⇄ HTTP 桥接<br/>探测 5177~5186 /health"]
    MCP["客户端内嵌 MCP<br/>127.0.0.1:5177<br/>tools.ts 工具注册表<br/>→ ipc/core 唯一实现"]
    FACADE["collect/facade.ts<br/>域门面"]
    ENGINE["collect/engine.ts<br/>任务编排引擎"]
    WS["browser-bridge.ts<br/>WebSocket :8765 /ws"]
    EXT["Chrome MV3 扩展<br/>background.js"]
    WEB["目标网页<br/>YouTube / 抖音 / Google…"]
    DB[("ops.db<br/>SQLite WAL")]
    UI["React 前端<br/>执行台/线索/工单/LTC"]

    WB --> SK --> BR
    BR -->|"JSON-RPC 透传"| MCP
    WB -.->|"本地 Agent 直连"| STD
    STD --> DB
    MCP --> FACADE
    MCP -->|"线索/策略/任务/经验 直读写"| DB
    FACADE --> ENGINE
    FACADE --> WS
    WS <-->|"令牌认证 + request_id"| EXT
    EXT -->|"executeScript 只读提取"| WEB
    ENGINE --> DB
    DB <-->|"bridge IPC"| UI
```

- **工具调用通道**：WorkBuddy 把 MCP 配成 command 模式（`bridge.mjs`）→ 桥扫描到客户端 HTTP 端口 → `POST /mcp` 透传。客户端离线时桥自动拉起（自愈重试一次）。
- **浏览器通道**：采集类工具经 `browser-bridge.ts` 的 WebSocket `:8765` 下发给本地 Chrome 扩展，扩展注入脚本读 DOM（需客户端在线，桥离线自动拉起客户端）。
- **数据通道**：线索/策略/任务/经验等工具直接读写 `ops.db`（WAL 模式，应用与 Agent 可并发）；前端渲染层经 Electron IPC 读写同一库。

### 时序一：采集任务的执行（核心）

任务执行是**两阶段**——`zhike_ext_task_run` 建完任务立即返回 taskId，真正的采集在后台异步跑；调用方用 `zhike_task_status` 轮询进度、`zhike_dataset_list` 读结果。

```mermaid
sequenceDiagram
    autonumber
    participant Agent as WorkBuddy
    participant Bridge as bridge.mjs
    participant MCP as 客户端 MCP :5177
    participant Facade as collect/facade
    participant Engine as collect/engine
    participant WSB as WS 桥 :8765
    participant Ext as Chrome 扩展
    participant Page as 目标网页
    participant DB as ops.db

    Agent->>Bridge: tools/call zhike_rule_set（保存规则）
    Bridge->>MCP: POST /mcp
    MCP->>DB: 版本化写入 capture_rules
    MCP-->>Agent: {id, version}

    Agent->>Bridge: tools/call zhike_ext_task_run（ruleId / rule + urls）
    Bridge->>MCP: POST /mcp
    MCP->>Facade: extTaskRun(input)
    Facade->>Facade: createTask / ensureTask（复用未收口任务→断点续采）
    Facade->>DB: 建 capture_tasks + task_items(pending)
    Facade->>Engine: void runTask(taskId)（后台，不阻塞）
    Facade-->>MCP: {taskId, total}
    MCP-->>Bridge: {taskId, total}
    Bridge-->>Agent: 立即返回 taskId

    rect rgb(235, 245, 255)
    Note over Engine,DB: 后台异步执行（分钟级）
    Engine->>DB: setTaskStatus('Running')，写审计
    loop 每个 pending 的 task_item（每轮检查暂停信号）
        Engine->>WSB: command('open_url', url)
        WSB->>Ext: WS request_id + 指令
        Ext->>Page: chrome.tabs.create(active:true) + 等 complete
        Ext-->>WSB: {tabId}
        WSB-->>Engine: {tabId}
        loop 翻页（受 maxItems / maxClicks 约束）
            Engine->>WSB: command('extract_page', tabId, rule)
            WSB->>Ext: WS 指令
            Ext->>Page: executeScript 注入 itemSelector/fields 提取
            Page-->>Ext: 结构化记录
            Ext-->>WSB: {records, nextSelectorFound}
            WSB-->>Engine: {records, nextSelectorFound}
            Engine->>DB: dedup_key UNIQUE 去重 → 写入 dataset
            opt 还有下一页且未超预算
                Engine->>WSB: command('click_next')
                WSB->>Ext: 翻页/滚动
            end
        end
        Engine->>WSB: command('close_tab', tabId)
        Engine->>DB: markItem(ok/failed)，attempts<3 失败自动重试一次
        Engine->>DB: refreshTaskProgress（从 task_items 实算进度）
    end
    Engine->>DB: 收口：failed>0→Failed，否则 Done（Paused 保持断点）
    end

    loop 轮询（每轮 3s）
        Agent->>MCP: zhike_task_status(taskId)
        MCP->>DB: 读 capture_tasks + task_items
        DB-->>Agent: {status, total, done, failed, collected, skipped}
    end
    Agent->>MCP: zhike_dataset_list(taskId) 读采集结果
```

### 时序二：从采集内容到线索，再到飞轮闭环

采集只是"存事实"；把内容变成线索、生成策略、派任务、回收经验，都由 WorkBuddy 经同一批 MCP 工具完成，形成Skill 驱动的飞轮。

**职责红线**：线索跟进任务和动作只由 WorkBuddy 设计并触发（ADR-0024）。DTC 不自动建跟进任务、不代发消息 / 加好友 / 发邮件 / 发评论 / 点赞 / 提交表单 / 点互动；它只承接任务、展示待办、记录用户执行结果与回填策略步骤。

```mermaid
sequenceDiagram
    autonumber
    participant Agent as WorkBuddy
    participant MCP as 客户端 MCP :5177
    participant DB as ops.db
    participant User as 用户
    participant UI as 前端执行台

    Agent->>MCP: zhike_snapshot_save（来源 URL/样本/任务关联）
    MCP->>DB: 写 source_snapshots
    Agent->>MCP: zhike_assess_conversion（逐条判断 convert/hold/discard）
    MCP->>DB: 写 conversion_assessments（信号/证据/排除理由）
    Agent->>MCP: zhike_write_comment_leads（带 followUpStrategy）
    MCP->>DB: 写 comment_leads + leads（策略一并提交）
    Agent->>MCP: zhike_create_action_task（挂线索/策略步骤/来源快照）
    MCP->>DB: 写 action_tasks（status=pending, created_by=workbuddy）

    UI->>MCP: 每 5s 轮询 actionTask:list
    MCP-->>UI: 待办任务列表
    User->>UI: 开始 / 完成 / 跳过（完成必填结果）
    UI->>MCP: bridge.actionTask.update → IPC
    MCP->>DB: action_tasks 状态流转（同表同源）

    Agent->>MCP: zhike_list_action_tasks + zhike_trace
    MCP-->>Agent: 执行结果 + 全链溯源
    Agent->>MCP: zhike_record_experience（source/judgment/task/timing）
    MCP->>DB: 写 flywheel_experience（confidence 排序）
    Note over Agent,DB: 下一轮开工先 zhike_list_experience 读经验 → 提升选源与任务质量
```

### 任务状态机与关键纪律

| 状态 | 含义 | 迁移 |
| --- | --- | --- |
| `Pending` | 已建任务、待执行 | → `Running`（runTask 启动） |
| `Running` | 后台逐 URL 采集中 | → `Done`（全成功）/ `Failed`（有失败项）/ `Paused`（用户暂停） |
| `Paused` | 用户暂停，剩余项保持 pending | → `Running`（续采：复用未收口任务，只跑 pending） |
| `Done` / `Failed` | 已收口 | `Failed` 经 `zhike_task_retry` 把 failed 项重置 pending → `Running` |

执行纪律（来自 `engine.ts` 与 `facade.ts`）：

- **立即返回、后台执行**：采集可长达分钟级，`ext_task_run` / `task_retry` 触发 `void runTask(...)` 不阻塞工具调用。
- **断点续采**：`ensureTask` 发现规则有未收口任务即复用；`runTask` 只跑 pending 项；暂停是 DB 状态即信号，每轮检查，跨进程安全。
- **失败自愈**：单 URL 失败自动重试一次（累计 `attempts < 3`），最终按 `task_items` 实算 `done`/`failed`。
- **内容去重**：`dataset.dedup_key` 唯一约束，重复内容静默跳过（状态码 `skipped = extracted - captured`）。
- **暂停/重试**：`pauseTask` 置 `Paused`；`retryTask` 把 failed 项重置 pending 后后台续跑同一任务。

## 技术特性

- **Skill 驱动飞轮**：WorkBuddy 用唯一 Skill `zhike-leads` 编排「采集→快照→判断→线索+策略→任务→经验回流」，MCP 工具面 48（接口统一：唯一实现 ipc/core，bridge 为纯协议桥）
- **采集合规**：本地 Chrome 扩展 + WS 桥读公开社媒内容，只采集不登录、不填表、不绕验证码；排除招标站
- **话术策略随线索**：每条线索带意图分级 + 分步骤话术，任务完成自动回填策略步骤状态
- **单一数据源**：线上运营以排期 store 为事实来源，发布即驱动规划进度/监控/分析
- **配置安全**：API Key 经主进程转发，不落渲染层请求

## 说明

- AI 能力默认适配建材家居/家装行业（装修意向识别），可通过调整 prompt 适配其他经销行业
- 业务数据为演示种子，接入真实后端时替换对应数据源即可

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源。

- 任何个人或组织均可自由使用、修改、分发本项目，包括商用
- 需保留原版权与许可声明；修改过的文件需携带变更声明
- 项目按"现状"提供，不含任何担保（详见 LICENSE）
- 如需贡献代码，默认视为以 Apache-2.0 协议提交
