# 线上运营 Agent 化 · 设计文档

> 状态：草稿（待评审） ｜ 负责人：- ｜ 最后更新：2026-10-28
>
> 对应工作清单：[01-工作清单.md](../01-工作清单.md) W1 · 1.2（M2 设计定稿 → M3 开发收口）

## 1. 背景与目标

v0.2 已确认决策（见工作清单 W1）：

1. 运营看板已下线（M1 完成），默认页临时指向线上运营
2. **线上运营模块整体 Agent 化**：Agent 面板成为「线上运营」的新主界面，现有 PDCA 页面（编排计划 / 工单 / 数据复盘）降级为 Agent 的工具视图
3. Agent 面板就绪后接管应用默认落地页

本篇回答四个问题：Agent 的能力边界是什么、能挂接哪些数据与操作、面板长什么样、M3 怎么拆任务。

## 2. 现状盘点（设计输入）

### 2.1 数据与状态层

| 数据域 | 位置 | 说明 |
| --- | --- | --- |
| 排期 | `useOnlineOpsStore.items`（SQLite `bridge.ops.schedule*`） | ScheduleItem：date/platform/title/type/status(Planned·Published)/time/content/exposure/clicks/leadsCaptured/publishedUrl/channelAccountId |
| 内容规划 | `useOnlineOpsStore.plans`（`bridge.ops.plan*`） | 各平台周目标 + 内容方向 |
| AI 运营计划 | `useOnlineOpsStore.opsPlan`（按周键持久化） | OpsPlan：主题/目标/各平台选题，`planToScheduleItems` 一键落排期 |
| 运营工单 | `useOpsTicketsStore`（TicketRecord，type=OperationalExecution） | 状态机 Pending→InProgress→Completed/Terminated，`opsScheduleId` 关联排期，操作日志落 `bridge.ops.ticketLog*` |
| 业务工单 | `useTicketsStore` | 全类型工单（预约/接待/量房/设计/需求确认/运营执行） |
| 发布记录 | `bridge.channel.publishRecordList` | 发布明细真值（Pending/DraftSaved/Published/Failed），按 opsItemId 关联 |
| 派生指标 | `store/online-ops.ts` 选择器 | selectWeekMetrics / calcWeekOverWeekDelta / selectMonthMetrics / selectOverdue / selectPlanProgress 等**纯函数**，Agent 可直接调用 |
| 线索域 | `bridge.lead.*` / `bridge.commentLead.*` / `bridge.followup.*` / `bridge.contract.*` | 线索池、评论线索（含 stats）、跟进待办（due）、合同 |
| 渠道 | `bridge.channel.accountList / describeAll` | 渠道账号健康度、能力描述 |
| 环境 | `useSettingsStore` | industry、aiConfigured、provider/model |

### 2.2 AI 服务形态

- 统一入口 `services/llm.ts`：`chat/chatText`，带指数退避重试、整体超时、signalId abort；apiKey 只在主进程，渲染层不传明文
- 现有 AI 能力全部是「**一次性 JSON 生成**」模式：`ops-planning.ts`（generateOpsPlan，冷启动/数据驱动双模式）、`ops-analysis.ts`（generateOpsReview）、`content-generation.ts`、`TitleAssistant`、`reply-suggest`、`comment-analysis` 等
- **缺口**：当前无多轮会话、无 tool-calling / 指令循环基建 —— 这是 Agent 化要新增的核心

### 2.3 UI 结构

- `OnlineOps`（index.tsx）：OpsHeader 四步进度条 + 3 个 Tab（calendar 编排计划&发布 / tickets 工单 / review 数据复盘）+ 4 个弹窗（ScheduleModal / ContentComposerModal / PublishModal / AiPlanModal）
- 弹窗编排、派单（dispatchTicketsForDate）、改期级联（syncLinkedTicketDates）、删除级联（confirmDelete）目前都写死在 index.tsx 组件内
- `App.tsx`：marketing 路由直接渲染 OnlineOps；`onNavigateAcquisition` 是现有的跨模块导航先例

## 3. Agent 能力边界

三类能力 + 一条红线。

### 3.1 数据问答（只读，直接执行）

Agent 用自然语言回答运营相关问题，底层是数据工具查询 + LLM 组织语言：

- 排期查询：「下周三发什么」「这个月还剩几条没发」
- 数据表现：「本周和上周比怎么样」「哪个平台留资率高」
- 待办状态：「今天有几个工单」「有没有逾期排期」
- 线索概览：「最近一周新增多少线索」「待跟进有哪些」
- 渠道健康：「哪个账号会话快过期了」

### 3.2 任务执行（写入，出确认卡）

Agent 代替用户完成运营动作，**写操作一律先在对话中出示操作卡片，用户确认后执行**（见 §6.3 分级）：

- 调整排期：新增 / 改期 / 改平台 / 删除（级联清理发布记录与未完成工单）
- 生成运营计划：带业务条件（主推/客群/活动）生成 OpsPlan → 确认后批量写入排期
- 生成内容：对指定排期生成文章/视频脚本，写回 item.content
- 工单流转：建单、推进状态（开始创作/完成）、记录备注
- 效果录入：补录曝光/点击/留资
- 周复盘：生成复盘结论并给出下周方向建议

### 3.3 跨视图导航

- Agent 面板内部：回复中插入「视图卡片」，点击切换到 日历/工单/复盘 工具视图，可带定位上下文（如高亮某条排期、滚到某张工单）
- 跨模块跳转：跳到 线索管理 / 投放中心 / B端获客 / 获客执行台 / 服务跟踪 / 渠道配置 / 设置（复用 `setActiveTab` 模式，参照 OnlineOps 现有 `onNavigateAcquisition` prop）

### 3.4 边界（明确不做）

| 不做 | 理由 |
| --- | --- |
| 直接执行渠道发布 | 发布走投放中心人工审批流（草稿箱 → 审批 → 发布），Agent 只能打开发布弹窗或跳转投放中心，不绕过人工环节 |
| 修改系统设置 / API Key | 安全边界；未配置 Key 时 Agent 引导去设置页 |
| 替客户发消息 / 自动回复 | 高风险外联动作，仍归 获客执行台 / 评论线索 模块管 |
| 获客自动化（mining/b2b 巡航）的启停控制 | 独立自动化引擎，有自身状态机；v0.2 Agent 只读其状态、提供跳转 |
| 修改业务工单（非运营工单）的业务数据 | 业务工单流转涉及线下履约，Agent 只读 |

## 4. Agent 可挂接的数据源与操作清单

工具命名遵循「动词_宾语」，每条标注实现挂点（现状代码直接复用，不新造轮子）。

### 4.1 数据问答类（只读）

| 工具 | 数据来源（挂点） |
| --- | --- |
| get_ops_overview | selectWeekMetrics + calcWeekOverWeekDelta + selectTodayTickets + selectOverdue 组合快照 |
| get_schedule_items(filter: 日期段/平台/状态/关键词) | `useOnlineOpsStore.items` 过滤 |
| get_schedule_detail(id) | items 单条（含 content、发布链接） |
| get_publish_records(opsItemId?) | `bridge.channel.publishRecordList` |
| get_ops_tickets(status?) | `useOpsTickets`（含逾期/今日选择器） |
| get_content_plans | store.plans + selectPlanProgress（含本周完成度） |
| get_ops_plan | store.opsPlan（当前 AI 计划） |
| get_leads(query) / get_leads_stats | `bridge.lead.list/count` |
| get_comment_leads_stats | `bridge.commentLead.stats` |
| get_followups_due | `bridge.followup.due` |
| get_channel_accounts | `bridge.channel.accountList`（含会话快照字段） |
| get_business_context | industry + businessProfile + aiConfigured |

### 4.2 任务执行类（写入，确认后执行）

| 工具 | 挂点 | 备注 |
| --- | --- | --- |
| create_schedules(drafts) | `addItem / addDraftItems` | 批量；今天到期的同步触发建单 |
| update_schedule(id, patch) | `updateItem` | **改期需级联同步关联工单**（现状逻辑在 index.tsx，见 §7 T3 抽服务） |
| delete_schedule(id) | removeItem + `bridge.channel.publishRecordRemoveByItem` + 工单清理 | 复制 confirmDelete 级联逻辑 → 抽服务 |
| apply_ops_plan(plan, conditions) | `generateOpsPlan` → 预览 → `planToScheduleItems` + `addDraftItems` | 两段式：先生成预览卡，确认后落排期 |
| generate_ops_review | `generateOpsReview` | 结果可作为下轮规划的输入 |
| generate_content(itemId, kind) | content-generation 现有服务 | 产出写回 item.content，出内容卡预览 |
| create_ops_ticket(scheduleId) | `createFor` | 幂等（已有未完成工单则提示） |
| advance_ops_ticket(id, status, note) | `advanceOpsTicket` | 状态机校验复用 store 现有逻辑 |
| record_metrics(itemId, exposure/clicks/leads) | `updateItem` | 效果补录 |
| navigate(view, focus?) | 面板内部视图切换 / `setActiveTab` | 见 §5.4 |

## 5. Agent 面板交互设计

### 5.1 信息架构与落地页

```
「线上运营」Tab（应用默认页）
└── OpsAgentPanel（新组件，App.tsx marketing 路由指向它）
    ├── Agent 对话区（主界面，默认展开）
    │   ├── 欢迎态：运营快照摘要 + 快捷指令 chips
    │   ├── 对话流：用户消息 / Agent 回复（含结构化卡片）
    │   └── 输入框（发送 / 停止按钮，复用 signalId abort）
    └── 工具视图区（PDCA 降级视图，Tab 切换）
        ├── ① 编排计划 & 发布（复用 OpsCalendar + 弹窗编排）
        ├── ② 工单（复用 TicketCenter）
        └── ③ 数据复盘（复用 DataReview）
```

- 布局建议：宽屏左右分栏（对话 40% / 工具视图 60%），窄屏上下折叠；对话区可一键收起，全屏看视图
- `App.tsx`：marketing 路由改指 OpsAgentPanel；OnlineOps **不删**，其三视图与弹窗体系被 OpsAgentPanel 复用（嵌入方式见 §7 T1）
- OpsHeader 的四步进度条保留但降级为工具视图区顶部的紧凑进度条（Agent 欢迎态里也呈现同源数据）

### 5.2 对话主界面

- **欢迎态**：不打空窗。进入即展示运营快照卡（本周已发/待发、今日待办、逾期数、周环比）+ 4 个快捷 chips：「今日待办」「本周数据怎么样」「生成下周计划」「逾期排期处理」
- **消息形态**：
  - 用户：纯文本
  - Agent：Markdown 文本 + 结构化卡片（见 5.3）
- **执行反馈**：Agent 执行确认后的写操作，在对话流中回执「已新增 3 条排期 [查看日历→]」，点击即跳视图
- **引导逻辑**：未配置 API Key 时，欢迎态显示引导卡「去设置配置 AI 模型」；会话中所有工具调用失败降级为错误气泡 + 重试按钮

### 5.3 结构化卡片（Agent 回复的组件协议）

| 卡片类型 | 内容 | 交互 |
| --- | --- | --- |
| 数据卡 | 指标表（曝光/点击/留资 + 环比） | 点击「看明细」切到复盘视图 |
| 排期卡 | 单条/一组排期（日期/平台/标题/状态） | 点击单条 → 切日历视图并高亮；整组 → 「写入日历」按钮 |
| 确认卡 | 写操作预览（改什么、影响几条关联工单） | 确认执行 / 取消；删除类附红线提示 |
| 内容卡 | 生成的文章/脚本预览（可折叠） | 应用到排期 / 重新生成 / 只保存草稿 |
| 计划卡 | OpsPlan：主题 + 各平台选题列表 | 「全部写入日历」/ 勾选部分写入 |
| 跳转卡 | 视图或模块入口 | 点击导航 |

### 5.4 跨视图导航与「引用」

- Agent 回复中任何引用排期/工单的实体都可点击 → 面板切到对应工具视图并定位（高亮 + 滚动到位）
- 反向引用：用户在工具视图中选中一条排期后，可点「问问 Agent」把该条上下文带给对话（预填问题）
- 导航不越权：跨模块跳转仅切换 App Tab，不自动执行目标模块内动作

### 5.5 会话与上下文

- **单会话**（v0.2 简化）：历史持久化到 `bridge.store`（key: `dtc-dms:agentSession`），重启可续聊
- **上下文注入**：system prompt（角色 + 行业 + 能力说明 + 工具协议）+ 每轮动态注入「运营快照摘要」（精选指标与待办计数，非全量 dump）；明细靠工具查询按需拉取
- **裁剪**：对话超过 N 轮（建议 20 轮）后，早期轮次摘要化，控制 token
- **中断**：Agent 思考/执行中输入框变为「停止」（复用 abortChat(signalId)）；执行中禁止并发发问

## 6. 关键设计决策

### D1 · Agent 编排循环放渲染层（推荐）

LLM 仍走 `bridge.llm.chat`，指令解析与工具执行在渲染层新服务 `services/ops-agent.ts` + 会话 store。

理由：
1. 数据问答的源头（zustand store 与派生选择器）就在渲染层，零新 IPC
2. 写操作直接调用现有 store action，天然复用校验、回滚、Toast 的既有行为
3. `dev:web` 浏览器降级模式下对话也能跑（除渠道类只读兜底外）
4. 主进程零改动，M3 工期可控

代价：刷新丢运行中会话 → 靠 §5.5 持久化兜底；后续如需后台长任务再迁主进程。

### D2 · 指令协议用「JSON 指令」而非原生 tool-calling（分期）

provider 有 openai/deepseek/custom 三种，custom 不保证支持 function calling。v0.2 采用与现有 AI 服务一致的约束 JSON 协议：

```
模型输出（严格 JSON，复用 extractJson 解析）：
{ "reply": "给用户看的话", "tool": { "name": "get_ops_overview", "args": {} } }
```

- 多轮循环：Agent 服务解析 tool → 执行 → 把结果序列化回 messages → 再调模型 → 直到输出无 tool 的纯回复（上限 5 轮防失控）
- 第二期（可选）：对 openai/deepseek 启用原生 tools 字段，custom 保持 JSON 协议 —— 仅在 JSON 协议实际遇到瓶颈时立项

### D3 · 写操作确认分级

| 级别 | 操作 | 交互 |
| --- | --- | --- |
| 直接执行 | 只读查询 | 无卡 |
| 单次确认 | 新增/改期排期、生成计划预览、生成内容、建单、推进工单、效果录入 | 确认卡 |
| 双重谨慎 | 删除排期（级联删发布记录+未完成工单）、清空类 | 确认卡 + 文案明示不可逆影响范围 |

理由：运营数据是用户资产，Agent 误操作代价高；确认卡成本可控，后续可对高频低风险操作（如效果录入）加「本次会话内免确认」白名单。

### D4 · PDCA 视图复用 OnlineOps，Agent 面板做外壳

不重写日历/工单/复盘三视图。OpsAgentPanel 作为外壳承载对话区 + Tab 切换，内部渲染 OnlineOps 的视图组件。OnlineOps 需要一次「嵌入化」改造（见 §7 T1），拆出弹窗编排与派单副作用，避免双实例重复挂载。

## 7. 分期实施建议（M3 任务拆解）

| # | 任务 | 内容 | 依赖 |
| --- | --- | --- | --- |
| T1 | OpsAgentPanel 骨架 | 新组件 + App.tsx marketing 路由切换 + 布局（对话区/视图区/收起交互） | - |
| T2 | OnlineOps 嵌入化改造 | 弹窗编排（Schedule/Composer/Publish/AiPlan）与派单/级联副作用从 index.tsx 拆出为可共享层，支持嵌入模式（隐藏重复头部） | T1 |
| T3 | 级联逻辑抽服务 | syncLinkedTicketDates / confirmDelete / 今日建单 收敛到 `services/schedule-mutations.ts`，UI 与 Agent 共用 | T2 |
| T4 | Agent 会话基建 | `store/ops-agent.ts`（消息流/执行态/持久化）+ `services/ops-agent.ts`（JSON 指令循环、轮次上限、abort） | T1 |
| T5 | 只读工具集 | §4.1 全部工具 + 运营快照注入 + 欢迎态/快捷 chips | T4 |
| T6 | 写入工具集 + 确认卡 | §4.2 全部工具 + 确认卡/回执卡组件 + 双重谨慎文案 | T3, T4 |
| T7 | 导航与引用 | 视图卡片跳转 + 定位高亮 + 「问问 Agent」反向引用 | T5 |
| T8 | 打磨与回归 | 未配 Key 引导、错误重试、长会话裁剪、关键 store/服务单测（运营模块现为测试盲区） | T5, T6 |
| T9 | 默认页切换收口 | 全量回归后确认 Agent 面板作为默认落地页体验稳定 | T8 |

建议顺序：T1→T2→T3→T4 并行 T5，先跑通「数据问答」闭环演示，再进 T6 写入闭环。

## 8. 风险与开放问题

| 风险 | 应对 |
| --- | --- |
| custom provider JSON 输出不稳定导致指令循环失败 | extractJson 兜底 + 失败重试 1 次 + 降级为纯文本回复并提示 |
| 长会话 token 膨胀 | §5.5 轮次摘要裁剪；工具结果只回传摘要与必要明细 |
| OnlineOps 嵌入改造回归风险（运营模块无自动化测试覆盖） | T3 抽服务时补 store/服务级单测；手工回归清单放 testing/ |
| 无流式输出，长回复等待感 | v0.2 接受整体返回 + 生成中动画；流式需主进程 IPC 改造，列后续优化 |
| 模型幻觉编造数据 | 数据一律由工具返回值填充，system prompt 强约束「不得虚构未查询到的数据」 |

**待评审确认**：

1. 写操作确认分级（D3）是否接受？是否需要「免确认白名单」进 v0.2？
2. 会话形态 v0.2 单会话（多会话管理暂缓）是否接受？
3. 流式输出本期不做（整体返回）是否接受？
4. OpsHeader 四步进度条保留位置（工具视图区顶部）是否认可？
