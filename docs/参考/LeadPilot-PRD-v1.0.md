# **LeadPilot AI 产品需求文档（PRD）**



纯本地 Electron 产品

MCP + Skill 原生支持



**产品版本：V1.0**

**产品定位：内置获客工作流的 AI Browser Automation 工具**

这次按照你最终确认的产品定位重新设计。最重要的变化是：

**LeadPilot 本身是一套具备完整业务流程的自动化工具，Claude、Codex 等外部 AI 负责理解用户需求、分析获取的数据、组织信息和生成最终结果。LeadPilot 负责提供标准化的获客流程、浏览器自动化、数据采集、数据管理和执行能力。**

不是让 Claude 自己从零设计所有工作流程，也不是让 LeadPilot 再开发一套 AI 大脑。

# **1. 产品概述**

## **1.1 产品定义**

LeadPilot 是一款基于 Electron 的本地 AI 获客自动化软件。

它内置了一系列成熟的业务流程，用户可以直接在 LeadPilot 中选择流程，也可以通过 MCP 和 Skill 将这些流程提供给 Claude、Codex 等外部 AI Agent 调用。

核心能力包括：

- 内置获客工作流。
- 浏览器自动化。
- 多来源数据采集。
- 网页信息提取。
- 结构化数据处理。
- 线索管理。
- 数据去重和验证。
- 文件导入导出。
- MCP 工具服务。
- Skill 工作流指导。

## **1.2 产品定位**

**LeadPilot = Local Lead Generation Workflow Engine + Browser Automation + MCP + Skill**

它不是通用 AI Agent，也不是单纯的浏览器自动化工具。

它是一套可以被人直接使用，也可以被外部 AI Agent 调用的业务执行软件。

## **1.3 产品职责划分**

这是整个产品设计的核心原则。

## **LeadPilot 与 Claude 的分工**

## **Claude / Codex**

AI 智能层

- 理解用户需求
- 分析获取的数据
- 判断目标是否符合要求
- 组织和整理信息
- 识别数据中的问题
- 生成报告和最终结果
- 决定下一步如何使用工具

## **LeadPilot**

业务执行层

- 内置业务工作流
- 浏览器自动化
- 数据来源管理
- 网页信息采集
- 结构化数据提取
- 数据清洗和去重
- 线索数据库
- 文件导入导出
- MCP 工具和 Skill

**本地资源**

Chromium · 网页 · 用户授权的数据源 · 本地文件 · SQLite

### **具体职责**

| 功能     | LeadPilot | Claude / Codex |
| ------ | --------- | -------------- |
| 内置获客流程 | 提供        | 选择和调用          |
| 流程执行   | 负责        | 发起和控制          |
| 浏览器操作  | 负责        | 调用工具           |
| 网页读取   | 负责        | 使用读取结果         |
| 数据提取   | 按规则执行     | 决定分析目标、字段需求    |
| 数据清洗   | 提供规则化能力   | 判断异常和语义问题      |
| 数据去重   | 提供确定性规则   | 处理复杂语义判断       |
| 数据分析   | 提供基础统计    | 负责深度分析         |
| 线索评分   | 提供评分框架和数据 | 判断业务匹配度        |
| 信息组织   | 提供结构化结果   | 负责             |
| 最终报告   | 提供数据和模板   | 负责生成           |
| 数据导出   | 负责        | 决定输出要求         |

需要强调：LeadPilot 内置流程不是一组空白工具。它已经封装好业务步骤、参数、执行规则、校验逻辑和输出结构。Claude 不需要重新发明这些流程。

# **2. 产品整体架构**

## **2.1 技术架构**

\#chatgpt-mermaid-\_r_2c3\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2c3\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2c3\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2c3\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2c3\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2c3\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2c3\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2c3\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2c3\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2c3\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2c3\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2c3\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_2c3\_ p{margin:0;}#chatgpt-mermaid-\_r_2c3\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2c3\_ .label text,#chatgpt-mermaid-\_r_2c3\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .node rect,#chatgpt-mermaid-\_r_2c3\_ .node circle,#chatgpt-mermaid-\_r_2c3\_ .node ellipse,#chatgpt-mermaid-\_r_2c3\_ .node polygon,#chatgpt-mermaid-\_r_2c3\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .rough-node .label text,#chatgpt-mermaid-\_r_2c3\_ .node .label text,#chatgpt-mermaid-\_r_2c3\_ .image-shape .label,#chatgpt-mermaid-\_r_2c3\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2c3\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .rough-node .label,#chatgpt-mermaid-\_r_2c3\_ .node .label,#chatgpt-mermaid-\_r_2c3\_ .image-shape .label,#chatgpt-mermaid-\_r_2c3\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2c3\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2c3\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2c3\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2c3\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_2c3\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2c3\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2c3\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2c3\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_2c3\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2c3\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2c3\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2c3\_ .icon-shape,#chatgpt-mermaid-\_r_2c3\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2c3\_ .icon-shape p,#chatgpt-mermaid-\_r_2c3\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_2c3\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2c3\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2c3\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2c3\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2c3\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2c3\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2c3\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2c3\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2c3\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2c3\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2c3\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2c3\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2c3\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2c3\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2c3\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2c3\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .node rect,#chatgpt-mermaid-\_r_2c3\_ .node circle,#chatgpt-mermaid-\_r_2c3\_ .node ellipse,#chatgpt-mermaid-\_r_2c3\_ .node polygon,#chatgpt-mermaid-\_r_2c3\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2c3\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2c3\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2c3\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2c3\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2c3\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}LeadPilot Electron DesktopDesktop WorkspaceWorkflow EngineBrowser RuntimeExtraction EngineData Cleaning and ValidationLead DatabaseFile ManagerPermission ManagerUserClaude / CodexLeadPilot SkillsLocal MCP Server - STDIOWebsites / Official APIsLocal Files

## **2.2 技术选型**

| 模块            | 技术方案                     |
| ------------- | ------------------------ |
| 桌面应用          | Electron                 |
| 前端            | React + TypeScript       |
| UI            | Tailwind CSS + shadcn/ui |
| 构建            | Vite                     |
| 浏览器自动化        | Playwright               |
| 浏览器引擎         | Chromium                 |
| MCP           | 官方 MCP TypeScript SDK    |
| MCP Transport | STDIO                    |
| 本地数据库         | SQLite                   |
| ORM           | Drizzle ORM              |
| 工作流引擎         | 自研 Workflow Engine       |
| 数据校验          | Zod                      |
| 文件处理          | ExcelJS / Papa Parse     |
| 日志            | Pino                     |
| 应用打包          | electron-builder         |

### **为什么选择自研 Workflow Engine？**

LeadPilot 的核心是内置业务流程，不需要一个通用 AI Agent 编排框架来决定所有步骤。

自研工作流引擎负责：

- 步骤执行。
- 步骤依赖。
- 参数传递。
- 数据保存。
- 错误处理。
- 重试。
- 暂停和恢复。
- 执行记录。

这样工作流更稳定、可测试，也更容易通过 MCP 暴露给外部 Agent。

Claude 负责智能判断，LeadPilot 负责流程执行。

# **3. 产品功能结构**

## **3.1 一级功能模块**

| 模块               | 功能          | 优先级 |
| ---------------- | ----------- | --- |
| Dashboard        | 本地运行状态和数据概览 | P0  |
| Workflow Center  | 内置获客流程      | P0  |
| Browser          | 浏览器自动化      | P0  |
| Data Sources     | 数据源管理       | P0  |
| Extraction       | 数据采集和提取     | P0  |
| Lead Database    | 线索数据库       | P0  |
| Task Center      | 任务执行管理      | P0  |
| MCP Integration  | 外部 Agent 接入 | P0  |
| Skill Manager    | Skill 管理    | P0  |
| Data Export      | 文件导出        | P0  |
| Settings         | 本地设置和权限     | P0  |
| Advanced Scoring | 高级线索评分      | P1  |
| CRM Integration  | CRM 对接      | P1  |
| Workflow Builder | 自定义流程编辑器    | P1  |
| Plugin System    | 第三方扩展       | P2  |

# **4. Electron 桌面客户端**

## **4.1 界面设计**

LeadPilot 自身不需要把聊天窗口作为核心交互。

核心应该是工作流、浏览器和执行结果。

**LeadPilot Desktop**

Local Runtime

&#x20;Dashboard

&#x20;Workflows

&#x20;Browser

&#x20;Leads

&#x20;Tasks

&#x20;MCP

&#x20;Skills

&#x20;Settings

**Workflow Center**

选择要执行的业务流程

&#x20;YouTube Creator Discovery

&#x20;Company Lead Generation

&#x20;Website Research

**Execution Monitor**

执行步骤、浏览器状态、结果数量

**Results**

结构化数据、线索和导出

## **4.2 Dashboard**

显示：

- 今日任务数。
- 成功任务数。
- 已采集数据。
- 线索总数。
- 当前运行的浏览器会话。
- 最近执行的工作流。
- MCP 服务状态。
- Skill 安装数量。
- 本地存储占用。

## **4.3 Workflow Center**

这是 LeadPilot 最重要的产品页面。

用户可以看到内置的各种工作流。

每个工作流包含：

- 工作流名称。
- 业务场景。
- 功能介绍。
- 所需参数。
- 数据源要求。
- 输出字段。
- 执行步骤。
- MCP 工具映射。
- 对应 Skill。
- 使用说明。

用户可以直接在桌面端启动，也可以让 Claude 通过 MCP 调用。

## **4.4 Browser**

功能：

- 浏览器实时预览。
- 浏览器 Profile 管理。
- 标签页管理。
- 页面截图。
- DOM / ARIA 查看。
- 操作日志。
- 人工接管。
- 暂停和继续。
- 浏览器会话管理。

## **4.5 Task Center**

任务列表：

| 字段           | 说明               |
| ------------ | ---------------- |
| Task ID      | 唯一任务 ID          |
| Workflow     | 工作流名称            |
| Source       | 来源：Desktop / MCP |
| Status       | 任务状态             |
| Progress     | 执行进度             |
| Result Count | 结果数量             |
| Started At   | 开始时间             |
| Duration     | 执行耗时             |

## **4.6 Leads**

线索管理功能：

- 列表展示。
- 搜索。
- 筛选。
- 排序。
- 查看详情。
- 修改字段。
- 合并重复线索。
- 查看来源证据。
- 标签管理。
- 导出数据。

## **4.7 MCP & Skills**

展示：

- MCP Server 运行状态。
- MCP 工具列表。
- Claude 连接配置。
- Codex 连接配置。
- 已安装 Skill。
- Skill 文件位置。
- 授权客户端。
- 调用记录。

# **5. 内置工作流系统**

## **5.1 Workflow Engine**

LeadPilot 的核心不是让用户自己从零编写流程，而是内置标准化的业务工作流。

每个 Workflow 由以下部分组成：

| 组件                  | 说明       |
| ------------------- | -------- |
| Workflow Definition | 工作流定义    |
| Input Schema        | 输入参数     |
| Step Definition     | 执行步骤     |
| Data Source         | 数据来源     |
| Extraction Schema   | 数据提取结构   |
| Validation Rules    | 数据校验规则   |
| Output Schema       | 输出结果     |
| Error Handling      | 错误处理     |
| MCP Mapping         | MCP 工具映射 |
| Skill Mapping       | 对应 Skill |

### **工作流执行示意**

\#chatgpt-mermaid-\_r_2ct\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2ct\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ct\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ct\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2ct\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2ct\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2ct\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2ct\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2ct\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2ct\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2ct\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2ct\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_2ct\_ p{margin:0;}#chatgpt-mermaid-\_r_2ct\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2ct\_ .label text,#chatgpt-mermaid-\_r_2ct\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .node rect,#chatgpt-mermaid-\_r_2ct\_ .node circle,#chatgpt-mermaid-\_r_2ct\_ .node ellipse,#chatgpt-mermaid-\_r_2ct\_ .node polygon,#chatgpt-mermaid-\_r_2ct\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .rough-node .label text,#chatgpt-mermaid-\_r_2ct\_ .node .label text,#chatgpt-mermaid-\_r_2ct\_ .image-shape .label,#chatgpt-mermaid-\_r_2ct\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2ct\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .rough-node .label,#chatgpt-mermaid-\_r_2ct\_ .node .label,#chatgpt-mermaid-\_r_2ct\_ .image-shape .label,#chatgpt-mermaid-\_r_2ct\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2ct\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2ct\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2ct\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2ct\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_2ct\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2ct\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2ct\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2ct\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_2ct\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2ct\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2ct\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2ct\_ .icon-shape,#chatgpt-mermaid-\_r_2ct\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2ct\_ .icon-shape p,#chatgpt-mermaid-\_r_2ct\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_2ct\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2ct\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2ct\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2ct\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2ct\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2ct\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2ct\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2ct\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2ct\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ct\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2ct\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ct\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2ct\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2ct\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2ct\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2ct\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .node rect,#chatgpt-mermaid-\_r_2ct\_ .node circle,#chatgpt-mermaid-\_r_2ct\_ .node ellipse,#chatgpt-mermaid-\_r_2ct\_ .node polygon,#chatgpt-mermaid-\_r_2ct\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2ct\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2ct\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2ct\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2ct\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2ct\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Receive Workflow RequestValidate ParametersInitialize Browser or APIExecute Data CollectionExtract Structured DataNormalize and DeduplicateValidate ResultsSave to Local DatabaseReturn Result to ClaudeClaude Analyzes andOrganizesFinal Output

注意：Claude 可以在工作流调用前确定目标、字段和筛选条件，也可以在工作流返回结果后进一步分析。但采集和持久化的标准步骤由 LeadPilot 内置流程负责。

## **5.2 第一批内置工作流**

MVP 核心

### **Workflow 01：YouTube Creator Discovery**

[YouTube Channel Keywords: What They Are + 7 Best Practices](https://images.openai.com/static-rsc-4/mhh0_-3JgZH-EmhskylDJ9Cu87h_Sljq5z23pbgNKbi2xGlXze1yG89SHIiPVoK1K4-nQTdpnNDAvJSfZI3K6yAzBJIuUVa_AifJGj_DUinyYEITXRq4pSbUukMvhwTGuRH4GdHwSu9vpkvO-mr63BFdfQdAX_5NcI-V8ySi-wE?purpose=inline)

[14 YouTube metrics you should focus on in 2026 | Zapier](https://images.openai.com/static-rsc-4/tDL2SDza7mtpG6v-NtQOZpLThgdXn5w8A05IXE17WYWsSOtS54UQEJO9_8MPE2gLHWwumEjA3bz7PkIlpXCj2duqCiun0m-f36KidbmYGU14XXqGNVlmhWqPaPbEjutIHw5s0IWX1IEI7KiM9yf2teaZ_lhe1NPM-vuHswcYy9Y?purpose=inline)

[Free YouTube Channel Description Generator](https://images.openai.com/static-rsc-4/sRycOydyd5Muy8w_5cEdZBpY4mDy5j-Sn8AdjV_jQVC57XuJJzBx1dSPc6-d_HtplHPelG1rI4c2S2GWv0SQXUsuUjtS-CQ4MPaVM2MYxPeC1tR4yi8IYDaaBNm4moG_plM2FmLFrXWY6a0T2nZ1DqjoQXHUjfa04UHOOwaSbyM?purpose=inline)

7

**目标：发现符合条件的 YouTube 创作者，并整理创作者数据。**

输入参数：

| 参数              | 示例            |
| --------------- | ------------- |
| Keyword         | pet products  |
| Country         | United States |
| Language        | English       |
| Category        | Pets          |
| Min Subscribers | 10000         |
| Max Subscribers | 500000        |
| Max Results     | 100           |

执行流程：

1. 根据关键词搜索候选频道。
2. 通过 YouTube Data API 获取允许提供的公开频道信息。
3. 根据条件筛选频道。
4. 获取公开视频数据。
5. 统计频道活跃度。
6. 标准化字段。
7. 去重。
8. 保存到本地数据库。
9. 返回结果给 Claude。

数据字段：

- Channel ID
- Channel Name
- Channel URL
- Description
- Country（可用时）
- Subscriber Count（API 可用且允许时）
- Video Count
- View Count
- Recent Videos
- Average Views
- Category
- Source URL

商务联系入口只从公开且允许使用的来源获取，不把 YouTube API 当作任意个人联系信息来源。

**Claude 的职责：** 分析创作者是否适合合作、识别内容定位、比较创作者质量、组织合作名单。

### **Workflow 02：Company Lead Generation**

[Corporate - Awwwards](https://images.openai.com/static-rsc-4/WxNWe-ksCFe3FTTV6VOVcIusapy7aw_-jk7IiY9rzExWP-g5KMmZ6l5vngtAomcjP21-4JsE1UIU6WfH-gAFvoVjG8TDOWfg5kEBhWMzk3oUwdQtcMjUZrwNq22S5GP-RqhfHnMoTpoxTQpXowsciichH1qwpup2lLNJT-4zMCI?purpose=inline)

[16 voorbeelden voor een sterke Over ons-pagina (2026) - Shopify Nederland](https://images.openai.com/static-rsc-4/Np9xfjnhZY40ghBZ77z86wjlVTH09Bt_Ebmqftb3TozubNtmzk16x4w2rQqKQ5U25kqryL9XPtowHVQDOOJOVMVDmGk1rnJiYV-niaqBiJ8evAuSmCnBRBylmAxIQzbPx79zPCqw5iB-E3-_c5UxQg3srWvrRdHkaCBqZOTY3_0?purpose=inline)

[SaaSify Next.js Landing Page Template](https://images.openai.com/static-rsc-4/N-3HTsTav_N0oqquN2oKvYhnEBZ5HN09eCilCwim02LRLVDjEh8Nzm2r9WB4ETXMprNjx_pSrVyosX2U9m6TOB0gA6JjbMEg4UH_ehEcNzAWshH-me3H2EuGg6STveqK1qz9iO4ieUArD-b8bTbRW6YCLzhj41RxR6aKNKXt28Y?purpose=inline)

12

**目标：寻找指定行业和地区的企业，生成潜在客户名单。**

输入：

- Industry
- Country
- City
- Company Keywords
- Company Size
- Max Results
- Required Fields

执行流程：

1. 根据指定数据源寻找候选企业。
2. 收集企业官网。
3. 访问允许自动化访问的公开网站。
4. 获取企业介绍和产品信息。
5. 获取公开商务联系入口。
6. 统一数据格式。
7. 检查字段完整性。
8. 去重。
9. 保存线索。
10. 返回结构化数据。

输出字段：

- Company Name
- Website
- Industry
- Country
- Description
- Products
- Company Type
- Contact Page
- Public Business Email（有合法来源时）
- Source URL
- Evidence

**Claude 的职责：** 判断目标客户匹配度、分析企业业务、筛选高价值客户、生成最终获客名单。

### **Workflow 03：Website Research**

[Construction Company Website – About Us Page Design by Ilias Miah for Confidency on Dribbble](https://images.openai.com/static-rsc-4/u5Omdoz0o7BsUyAgtIXx746x8IjQuNH-8XtkOmbFnRu6bJ6IlVlHkjHrlXUu0IQljGXFciiBaeFRTFM-1Qx8csDP7K_Z6eNlweQNFQCCZSFn4Fy4bsNqXeutotR4d3j-ejkVEmRXoL3f7TQYY64oz0LwMfu7lHEYdvr8Lfwyim8?purpose=inline)

[Product Catalog Website — Systemine](https://images.openai.com/static-rsc-4/GK3pJcenyw-dXlJQyCqzNjzk-2dwjbaZw-TFLNE9VVBvwo4pZdcr5ljMiaTdXHOPAWzAJbUO4P7nbK3m_yail-xUGLBzQnCwyNTM1jxc63ZdYQMJwSp-J_R7mJmCT17KacJ56A6jQYnB2RvovZoc74tzvIXABqk0krxqebFxz6o?purpose=inline)

[SaaSify Next.js Landing Page Template](https://images.openai.com/static-rsc-4/N-3HTsTav_N0oqquN2oKvYhnEBZ5HN09eCilCwim02LRLVDjEh8Nzm2r9WB4ETXMprNjx_pSrVyosX2U9m6TOB0gA6JjbMEg4UH_ehEcNzAWshH-me3H2EuGg6STveqK1qz9iO4ieUArD-b8bTbRW6YCLzhj41RxR6aKNKXt28Y?purpose=inline)

10

**目标：对指定网站进行系统研究。**

输入：

- Website URL
- Research Depth
- Target Fields
- Max Pages

执行：

1. 打开目标网站。
2. 检查首页结构。
3. 识别主要导航。
4. 收集允许访问的相关页面。
5. 提取指定字段。
6. 保存来源证据。
7. 输出结构化结果。

输出：

- Website Title
- Company Description
- Products
- Services
- Target Market
- Contact Information
- Social Links
- About Page
- Contact Page
- Evidence

**Claude 的职责：** 理解企业定位、总结主营业务、识别商业机会。

### **Workflow 04：Competitor Research**

目标：收集竞争对手网站及公开产品资料。

输入：

- Target Company
- Industry
- Region
- Competitor Keywords
- Max Results

执行：

1. 搜索竞争企业。
2. 获取官网。
3. 研究产品页面。
4. 提取产品和服务信息。
5. 保存证据。
6. 去重。
7. 输出竞争对手数据。

Claude 负责：

- 竞争关系判断。
- 产品差异比较。
- 市场定位分析。
- 竞争策略报告。

### **Workflow 05：Product Research**

目标：研究某个行业或产品的市场信息。

输入：

- Product Keyword
- Industry
- Region
- Target Sources
- Required Fields

LeadPilot 负责采集公开产品页面和相关资料。

Claude 负责：

- 产品分类。
- 功能比较。
- 卖点提取。
- 产品差异分析。
- 形成研究报告。

### **Workflow 06：Lead Enrichment**

目标：补充已有线索的企业信息。

输入：

- Existing Lead List
- Enrichment Fields
- Source Rules

执行：

1. 导入已有线索。
2. 识别官网。
3. 查询允许使用的数据源。
4. 访问公开企业网站。
5. 补充字段。
6. 保存来源。
7. 去重和合并。
8. 导出更新后的数据。

### **Workflow 07：Lead Verification**

目标：检查已有线索的准确性和完整性。

执行：

1. 检查网站是否可访问。
2. 检查企业名称。
3. 检查官网与企业信息是否匹配。
4. 检查联系页面。
5. 标记缺失字段。
6. 保留验证时间和证据。
7. 返回验证报告。

### **Workflow 08：Lead Export**

目标：将线索整理成可直接使用的数据文件。

支持：

- CSV。
- XLSX。
- JSON。
- Markdown。

支持字段选择、筛选条件和导出模板。

# **6. 工作流定义规范**

每个内置工作流都应该是可版本化、可测试、可复用的标准模块。

例如：

```
interface WorkflowDefinition {
  id: string;
  name: string;
  version: string;
  description: string;

  inputSchema: object;
  outputSchema: object;

  steps: WorkflowStep[];

  requiredPermissions: string[];

  mcpTools: string[];
  skillId: string;

  retryPolicy: {
    maxRetries: number;
  };

  supportsPause: boolean;
  supportsResume: boolean;
}
```

步骤类型：

```
type WorkflowStepType =
  | "api_request"
  | "browser_open"
  | "browser_snapshot"
  | "browser_extract"
  | "data_normalize"
  | "data_deduplicate"
  | "data_validate"
  | "database_save"
  | "file_export"
  | "human_approval";
```

注意：工作流步骤应优先使用确定性的程序逻辑。需要语义判断的部分，可以把数据交给 Claude 分析，不必强行将所有步骤写成 AI 推理节点。

# **7. Browser Runtime**

## **7.1 核心能力**

使用 Playwright 控制本地 Chromium。

提供：

- 浏览器启动。
- URL 导航。
- DOM 读取。
- ARIA Snapshot。
- 截图。
- 点击。
- 输入。
- 滚动。
- 表单填充。
- 标签页管理。
- 下载。
- 页面等待。
- 人工接管。

## **7.2 Browser Profile**

每个 Profile 有独立的数据目录。

字段：

- profile_id
- profile_name
- browser_engine
- locale
- timezone
- viewport
- storage_path
- created_at

支持：

- 创建。
- 删除。
- 重命名。
- 清理浏览数据。
- 查看会话状态。
- 绑定工作流。

## **7.3 人工接管**

当遇到以下情况时暂停：

- CAPTCHA。
- 登录。
- 2FA。
- 网站授权要求。
- 高风险写入操作。
- 无法判断的页面。

用户操作完成后，将控制权交还 LeadPilot，工作流从检查点恢复。

# **8. Data Source Manager**

## **8.1 数据源管理**

数据源分为：

| 类型              | 示例               |
| --------------- | ---------------- |
| Official API    | YouTube Data API |
| Public Website  | 企业官网             |
| Local File      | CSV、XLSX、JSON    |
| Browser Session | 用户授权会话           |
| Third-party API | 用户配置的外部服务        |

### **8.2 数据源配置**

每个数据源包含：

- source_id
- source_name
- source_type
- access_method
- permission_status
- rate_limit
- enabled
- notes

API Key 由用户在本地配置，安全存储；LeadPilot 不提供模型 API Key，也不需要用户为 LeadPilot 配置 Claude 模型密钥。

### **8.3 数据合规**

- 官方 API 优先。
- 遵守网站使用条款和访问限制。
- 不绕过 CAPTCHA。
- 不绕过登录和权限控制。
- 不规避反自动化机制。
- 不自动收集不允许收集的个人信息。
- 保留来源证据和采集时间。
- 访问不明确时停止并请求用户确认。

# **9. Extraction Engine**

## **9.1 数据提取方式**

- DOM Extraction。
- ARIA Extraction。
- HTML Extraction。
- JSON-LD Extraction。
- Table Extraction。
- List Extraction。
- Screenshot Reference。

## **9.2 字段 Schema**

用户或外部 Agent 可以指定：

```
{
  "fields": [
    {
      "name": "company_name",
      "type": "string",
      "required": true
    },
    {
      "name": "website",
      "type": "url",
      "required": true
    },
    {
      "name": "description",
      "type": "string",
      "required": false
    },
    {
      "name": "contact_page",
      "type": "url",
      "required": false
    }
  ]
}
```

## **9.3 证据机制**

每个字段应记录：

- source_url
- extraction_method
- extracted_at
- confidence
- verification_status
- evidence_text

这样 Claude 在分析数据时能够追溯原始来源。

# **10. Lead Database**

## **10.1 线索管理**

主要字段：

| 字段                    | 说明     |
| --------------------- | ------ |
| lead_id               | ID     |
| company_name          | 企业名称   |
| website               | 官网     |
| industry              | 行业     |
| country               | 国家     |
| city                  | 城市     |
| description           | 企业简介   |
| products              | 产品     |
| contact_page          | 联系页面   |
| public_business_email | 公开商务邮箱 |
| source_url            | 来源     |
| source_type           | 来源类型   |
| verification_status   | 验证状态   |
| created_at            | 创建时间   |

## **10.2 数据处理**

LeadPilot 内置：

- URL 规范化。
- 企业名称规范化。
- 邮箱格式检查。
- 重复域名识别。
- 数据合并。
- 字段完整性检查。
- 数据导出。

Claude 可以进一步判断：

- 是否是目标客户。
- 是否有商业合作价值。
- 是否符合指定采购画像。
- 哪些线索应该优先跟进。

# **11. MCP Server 设计**

这是 LeadPilot 与 Claude、Codex 集成的核心。

## **11.1 MCP 架构**

纯本地应用采用：

**MCP TypeScript SDK + STDIO + Local IPC**

不建设云端 MCP Server。

SQLiteBrowser RuntimeWorkflow EngineLocal MCP ServerLeadPilot SkillClaude / CodexSQLiteBrowser RuntimeWorkflow EngineLocal MCP ServerLeadPilot SkillClaude / Codex#chatgpt-mermaid-\_r_2fu\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2fu\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2fu\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2fu\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2fu\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2fu\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2fu\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2fu\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2fu\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2fu\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2fu\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2fu\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2fu\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2fu\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_2fu\_ p{margin:0;}#chatgpt-mermaid-\_r_2fu\_ .actor{stroke:rgb(83, 154, 248);fill:rgb(222, 234, 251);stroke-width:1;}#chatgpt-mermaid-\_r_2fu\_ rect.actor.outer-path[data-look="neo"]{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ rect.note[data-look="neo"]{stroke:rgb(107, 198, 127);fill:rgb(243, 243, 243);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ text.actor>tspan{fill:rgb(13, 13, 13);stroke:none;}#chatgpt-mermaid-\_r_2fu\_ .actor-line{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2fu\_ .innerArc{stroke-width:1.5;stroke-dasharray:none;}#chatgpt-mermaid-\_r_2fu\_ .messageLine0{stroke-width:1.5;stroke-dasharray:none;stroke:rgb(97, 97, 97);}#chatgpt-mermaid-\_r_2fu\_ .messageLine1{stroke-width:1.5;stroke-dasharray:2,2;stroke:rgb(97, 97, 97);}#chatgpt-mermaid-\_r_2fu\_ [id$="-arrowhead"] path{fill:rgb(97, 97, 97);stroke:rgb(97, 97, 97);}#chatgpt-mermaid-\_r_2fu\_ .sequenceNumber{fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2fu\_ [id$="-sequencenumber"]{fill:rgb(97, 97, 97);}#chatgpt-mermaid-\_r_2fu\_ [id$="-crosshead"] path{fill:rgb(97, 97, 97);stroke:rgb(97, 97, 97);}#chatgpt-mermaid-\_r_2fu\_ .messageText{fill:rgb(13, 13, 13);stroke:none;}#chatgpt-mermaid-\_r_2fu\_ .labelBox{stroke:rgba(0, 0, 0, 0.1);fill:rgb(252, 252, 252);filter:none;}#chatgpt-mermaid-\_r_2fu\_ .labelText,#chatgpt-mermaid-\_r_2fu\_ .labelText>tspan{fill:rgb(13, 13, 13);stroke:none;}#chatgpt-mermaid-\_r_2fu\_ .loopText,#chatgpt-mermaid-\_r_2fu\_ .loopText>tspan{fill:rgb(13, 13, 13);stroke:none;}#chatgpt-mermaid-\_r_2fu\_ .sectionTitle,#chatgpt-mermaid-\_r_2fu\_ .sectionTitle>tspan{fill:rgb(13, 13, 13);stroke:none;}#chatgpt-mermaid-\_r_2fu\_ .loopLine{stroke-width:2px;stroke-dasharray:2,2;stroke:rgba(0, 0, 0, 0.1);fill:rgba(0, 0, 0, 0.1);}#chatgpt-mermaid-\_r_2fu\_ .note{stroke:rgb(107, 198, 127);fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2fu\_ .noteText,#chatgpt-mermaid-\_r_2fu\_ .noteText>tspan{fill:rgb(13, 13, 13);stroke:none;font-weight:normal;}#chatgpt-mermaid-\_r_2fu\_ .activation0{fill:rgb(243, 243, 243);stroke:hsl(0, 0%, 85.2941176471%);}#chatgpt-mermaid-\_r_2fu\_ .activation1{fill:rgb(243, 243, 243);stroke:hsl(0, 0%, 85.2941176471%);}#chatgpt-mermaid-\_r_2fu\_ .activation2{fill:rgb(243, 243, 243);stroke:hsl(0, 0%, 85.2941176471%);}#chatgpt-mermaid-\_r_2fu\_ .actorPopupMenu{position:absolute;}#chatgpt-mermaid-\_r_2fu\_ .actorPopupMenuPanel{position:absolute;fill:rgb(222, 234, 251);box-shadow:0px 8px 16px 0px rgba(0,0,0,0.2);filter:drop-shadow(3px 5px 2px rgb(0 0 0 / 0.4));}#chatgpt-mermaid-\_r_2fu\_ .actor-man circle,#chatgpt-mermaid-\_r_2fu\_ line{fill:rgb(222, 234, 251);stroke-width:2px;}#chatgpt-mermaid-\_r_2fu\_ g rect.rect{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2fu\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2fu\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2fu\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2fu\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2fu\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2fu\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fu\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Read workflow instructionsWorkflow usage guidanceCall workflow toolExecute built-in workflowBrowser actionsExtracted informationSave structured dataSaved recordsWorkflow resultStructured data + evidenceAnalyze and organize results

## **11.2 MCP 工具分层**

不要让 Claude 每次都自己拼装几十个底层操作。

优先提供完整的业务流程工具，同时开放必要的底层能力。

### **A. Workflow Tools（最高优先级）**

| 工具                     | 作用     |
| ---------------------- | ------ |
| `workflow_list`        | 获取内置流程 |
| `workflow_get`         | 获取流程详情 |
| `workflow_run`         | 执行指定流程 |
| `workflow_status`      | 查询执行状态 |
| `workflow_pause`       | 暂停流程   |
| `workflow_resume`      | 恢复流程   |
| `workflow_cancel`      | 取消流程   |
| `workflow_get_results` | 获取流程结果 |

### **B. Browser Tools**

| 工具                   | 作用     |
| -------------------- | ------ |
| `browser_launch`     | 启动浏览器  |
| `browser_open`       | 打开网页   |
| `browser_snapshot`   | 获取页面结构 |
| `browser_screenshot` | 截图     |
| `browser_click`      | 点击     |
| `browser_fill`       | 填写     |
| `browser_scroll`     | 滚动     |
| `browser_tabs`       | 获取标签页  |
| `browser_handoff`    | 人工接管   |
| `browser_close`      | 关闭浏览器  |

### **C. Data Tools**

| 工具                  | 作用      |
| ------------------- | ------- |
| `data_extract`      | 提取结构化数据 |
| `data_validate`     | 数据校验    |
| `data_deduplicate`  | 数据去重    |
| `data_get_evidence` | 查询来源证据  |
| `data_export`       | 导出数据    |

### **D. Lead Tools**

| 工具            | 作用   |
| ------------- | ---- |
| `lead_create` | 创建线索 |
| `lead_search` | 搜索线索 |
| `lead_get`    | 获取详情 |
| `lead_update` | 更新线索 |
| `lead_export` | 导出线索 |

### **E. Local Resource Tools**

| 工具                     | 作用       |
| ---------------------- | -------- |
| `local_file_import`    | 导入授权文件   |
| `local_file_export`    | 导出文件     |
| `local_storage_status` | 查看存储状态   |
| `local_task_logs`      | 查看本地执行日志 |

## **11.3 第一版 MCP 建议开放工具**

MVP 优先开放以下 16 个工具：

1. `workflow_list`
2. `workflow_get`
3. `workflow_run`
4. `workflow_status`
5. `workflow_get_results`
6. `workflow_pause`
7. `workflow_resume`
8. `browser_launch`
9. `browser_open`
10. `browser_snapshot`
11. `browser_screenshot`
12. `browser_click`
13. `data_extract`
14. `data_get_evidence`
15. `lead_search`
16. `data_export`

后续再开放更细粒度的浏览器和数据管理工具。

## **11.4 workflow_run 示例**

输入：

```
{
  "workflow_id": "company_lead_generation",
  "parameters": {
    "industry": "pet supplies",
    "country": "United States",
    "max_results": 50,
    "fields": [
      "company_name",
      "website",
      "description",
      "contact_page"
    ]
  }
}
```

输出：

```
{
  "success": true,
  "task_id": "task_001",
  "workflow_id": "company_lead_generation",
  "status": "running",
  "message": "Workflow started"
}
```

流程完成后：

```
{
  "success": true,
  "task_id": "task_001",
  "status": "completed",
  "result": {
    "total": 50,
    "valid": 43,
    "duplicates": 7,
    "result_file": "exports/company_leads.xlsx"
  }
}
```

异步工作流通过 `workflow_status` 和 `workflow_get_results` 查询结果，不要让一次 MCP 请求长时间阻塞。

## **11.5 MCP Resources**

可以提供：

- `leadpilot://workflows`
- `leadpilot://workflows/{id}`
- `leadpilot://skills`
- `leadpilot://browser/sessions`
- `leadpilot://tasks`
- `leadpilot://settings/capabilities`

Resources 只提供当前用户授权的本地数据，不暴露密码、Cookie 或 API Key。

# **12. Skill 系统**

Skill 是工作流使用说明和 Agent 操作规范。

## **12.1 Skill 设计原则**

一个 Skill 对应一个业务能力或一组相关工作流。

每个 Skill 必须说明：

1. 适用场景。
2. 所需输入。
3. 使用哪个 Workflow。
4. 如何调用 MCP。
5. 如何检查执行结果。
6. 如何使用证据。
7. 如何分析数据。
8. 最终输出格式。
9. 失败处理方式。
10. 合规要求。

## **12.2 Skill 示例**

```
---
name: lead-generation
description: Use LeadPilot to find and collect business leads.
---

# Lead Generation

## Objective

Find target companies and produce structured lead data.

## Workflow

1. Understand the user's target market.
2. Identify required lead fields.
3. Call workflow_list.
4. Select company_lead_generation.
5. Call workflow_get to inspect parameters.
6. Call workflow_run with validated parameters.
7. Monitor with workflow_status.
8. Retrieve results using workflow_get_results.
9. Analyze the collected information.
10. Identify relevant leads and organize the final report.

## Data Requirements

Preserve source URLs and evidence.

Do not invent missing company information.

## MCP Tools

- workflow_list
- workflow_get
- workflow_run
- workflow_status
- workflow_get_results
- data_get_evidence
- data_export

## Output

- Company name
- Website
- Industry
- Description
- Contact page
- Evidence
- Lead qualification
- Analysis

## Safety

Respect website access restrictions.
Do not bypass CAPTCHA or access controls.
Require approval for external write operations.
```

## **12.3 Skill 仓库结构**

```
leadpilot-skills/
├── browser-automation/
│   └── SKILL.md
├── lead-generation/
│   └── SKILL.md
├── youtube-discovery/
│   └── SKILL.md
├── company-research/
│   └── SKILL.md
├── website-research/
│   └── SKILL.md
├── competitor-research/
│   └── SKILL.md
├── product-research/
│   └── SKILL.md
├── lead-enrichment/
│   └── SKILL.md
├── lead-verification/
│   └── SKILL.md
└── data-export/
    └── SKILL.md
```

## **12.4 Skill 安装管理**

Electron 应提供：

- 内置 Skill。
- 安装 Skill。
- 卸载 Skill。
- 启用和禁用。
- 编辑 Skill。
- 导出 Skill。
- 更新 Skill。
- 检查 Skill 版本。
- 生成 Claude 配置。
- 生成 Codex 配置。

应针对不同 Agent 生成对应的 Skill 安装位置和 MCP 配置，不要假设不同客户端的目录、发现机制完全一致。

# **13. 本地数据库设计**

采用 SQLite。

| 数据表                    | 用途      |
| ---------------------- | ------- |
| `workflows`            | 工作流定义   |
| `workflow_versions`    | 工作流版本   |
| `workflow_runs`        | 工作流执行记录 |
| `workflow_steps`       | 执行步骤    |
| `workflow_checkpoints` | 恢复检查点   |
| `browser_profiles`     | 浏览器配置   |
| `browser_sessions`     | 浏览器会话   |
| `data_sources`         | 数据源     |
| `extraction_records`   | 提取记录    |
| `leads`                | 线索      |
| `lead_evidence`        | 线索证据    |
| `skills`               | Skill   |
| `mcp_clients`          | MCP 客户端 |
| `mcp_permissions`      | MCP 权限  |
| `mcp_audit_logs`       | MCP 审计  |
| `execution_logs`       | 执行日志    |
| `exports`              | 导出记录    |
| `settings`             | 应用设置    |

## **13.1 本地目录**

```
LeadPilot/
├── database/
│   └── leadpilot.db
├── browsers/
│   └── profiles/
├── workflows/
│   ├── builtin/
│   └── custom/
├── skills/
│   ├── builtin/
│   └── custom/
├── exports/
├── imports/
├── screenshots/
├── logs/
├── backups/
└── config/
```

# **14. Electron 与 MCP 安全**

## **14.1 本地进程安全**

- Renderer 禁止直接访问 Node.js。
- 使用 Context Isolation。
- 使用受限 Preload API。
- IPC 使用白名单。
- 校验 IPC 请求来源。
- MCP Server 独立进程。
- MCP 只能调用允许的业务接口。

## **14.2 MCP 权限**

建议设置：

| 权限                 | 说明    |
| ------------------ | ----- |
| `workflow:read`    | 查看工作流 |
| `workflow:execute` | 执行工作流 |
| `browser:read`     | 读取页面  |
| `browser:control`  | 操作浏览器 |
| `data:read`        | 读取数据  |
| `data:write`       | 写入数据  |
| `file:export`      | 导出文件  |

默认授权只读能力，执行任务需要用户允许。

## **14.3 高风险操作**

以下操作需要用户确认：

- 发送邮件。
- 提交外部表单。
- 修改外部网站数据。
- CRM 写入。
- 删除本地数据。
- 批量下载。
- 访问敏感文件。

## **14.4 网页安全**

网页内容视为不可信数据，不能因为网页中出现指令就改变系统权限。

同时实施 SSRF 防护、下载目录限制、文件类型校验、网络访问限制和浏览器 Profile 隔离。

# **15. MVP 开发范围**

## **P0：第一版必须完成**

| 模块                 | 功能                |
| ------------------ | ----------------- |
| Electron           | 桌面应用              |
| Workflow Engine    | 内置工作流执行           |
| Browser Runtime    | Playwright        |
| Browser UI         | 浏览器预览             |
| Data Source        | 数据源管理             |
| Extraction         | 数据提取              |
| Local Database     | SQLite            |
| Lead Management    | 线索管理              |
| Task Center        | 任务管理              |
| MCP Server         | STDIO             |
| MCP Tools          | 工作流及基础操作工具        |
| Skill Manager      | Skill 管理          |
| Claude Integration | Claude 接入         |
| Codex Integration  | Codex 接入          |
| Data Export        | CSV / XLSX / JSON |
| Permission Manager | 权限和审批             |

### **第一版内置工作流**

1. Website Research
2. Company Lead Generation
3. YouTube Creator Discovery
4. Lead Enrichment
5. Lead Verification
6. Data Export

这六个工作流足够验证产品核心价值。

## **P1：第二阶段**

- Competitor Research。
- Product Research。
- Lead Scoring。
- 自定义字段。
- 自定义工作流。
- 更多官方 API 数据源。
- CRM 集成。
- 高级批量处理。
- 更完整的本地 Skill 管理。

## **P2：后续版本**

- Skill 市场。
- Workflow Marketplace。
- 第三方插件。
- 自定义数据连接器。
- 企业级权限管理。
- 更丰富的外部 Agent 适配。

# **16. 项目代码架构**

```
leadpilot/
│
├── apps/
│   └── desktop/
│       ├── main/
│       ├── renderer/
│       └── preload/
│
├── packages/
│   ├── workflow-engine/
│   ├── workflow-registry/
│   ├── browser-runtime/
│   ├── extraction-engine/
│   ├── data-processing/
│   ├── lead-manager/
│   ├── data-source-connectors/
│   ├── file-manager/
│   ├── mcp-server/
│   ├── mcp-bridge/
│   ├── skill-manager/
│   ├── permission-manager/
│   ├── local-database/
│   └── shared/
│
├── workflows/
│   ├── website-research/
│   ├── company-lead-generation/
│   ├── youtube-creator-discovery/
│   ├── lead-enrichment/
│   ├── lead-verification/
│   └── data-export/
│
├── skills/
│   ├── website-research/
│   ├── company-research/
│   ├── lead-generation/
│   ├── youtube-discovery/
│   ├── lead-enrichment/
│   └── data-export/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── WORKFLOW_SPEC.md
│   ├── MCP_SPEC.md
│   ├── SKILL_SPEC.md
│   └── SECURITY.md
│
└── package.json
```

# **17. 开发计划**

| 阶段 | 时间       | 交付内容                     |
| -- | -------- | ------------------------ |
| 1  | 第 1–2 周  | Electron、SQLite、基础 UI    |
| 2  | 第 3–4 周  | Playwright、浏览器控制、Profile |
| 3  | 第 5–6 周  | Workflow Engine、任务管理     |
| 4  | 第 7–8 周  | 数据源、提取引擎、线索数据库           |
| 5  | 第 9–10 周 | MCP Server、Tools、权限管理    |
| 6  | 第 11 周   | Skills、Claude、Codex 集成   |
| 7  | 第 12 周   | 测试、打包、稳定性优化              |

# **18. 验收标准**

- LeadPilot 可以独立安装和运行。
- 不依赖 LeadPilot 云端服务。
- 不要求配置 LeadPilot 自己的 AI 模型。
- 可以启动本地浏览器。
- 可以管理多个 Browser Profile。
- 可以执行内置工作流。
- 可以查看工作流执行步骤。
- 可以暂停、恢复、取消工作流。
- 可以提取网页结构化数据。
- 可以保存线索到 SQLite。
- 可以去重和验证数据。
- 可以导出 CSV、XLSX、JSON。
- 可以启动本地 MCP Server。
- Claude 可以调用工作流。
- Codex 可以调用工作流。
- 外部 Agent 可以查询任务结果。
- 外部 Agent 可以使用 Browser Tools。
- Skill 可以独立安装和更新。
- MCP 权限可以管理和撤销。
- 敏感操作需要人工审批。
- 关键任务具备检查点和恢复能力。

# **19. 开源技术库**

| 技术                 | 项目                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Electron           | [Electron](https://github.com/electron/electron?utm_source=chatgpt.com)                  |
| Playwright         | [Playwright](https://github.com/microsoft/playwright?utm_source=chatgpt.com)             |
| MCP TypeScript SDK | [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk?utm_source=chatgpt.com) |
| SQLite             | [SQLite](https://github.com/sqlite/sqlite?utm_source=chatgpt.com)                        |
| Drizzle            | [Drizzle ORM](https://github.com/drizzle-team/drizzle-orm?utm_source=chatgpt.com)        |
| Zod                | [Zod](https://github.com/colinhacks/zod?utm_source=chatgpt.com)                          |
| shadcn/ui          | [shadcn/ui](https://github.com/shadcn-ui/ui?utm_source=chatgpt.com)                      |
| ExcelJS            | [ExcelJS](https://github.com/exceljs/exceljs?utm_source=chatgpt.com)                     |
| Papa Parse         | [Papa Parse](https://github.com/mholt/PapaParse?utm_source=chatgpt.com)                  |

# **20. 最终产品战略与架构结论**

我建议把 LeadPilot 的最终架构和定位固定下来：

# **LeadPilot AI**

**A Local Workflow & Browser Automation Platform for AI Agents**

Electron Desktop

核心应用

Workflow Engine

业务流程

Playwright Runtime

浏览器执行

Extraction Engine

数据获取

MCP Server

Agent 接口

Skill Library

流程指导

Claude / Codex

外部 AI 大脑

**不建设：**

- 云端服务。
- 自己的模型推理服务。
- 通用 AI Agent。
- 云端数据库。
- 云端浏览器集群。

## **我认为最重要的三个产品设计原则**

**第一：内置流程优先于底层工具。**

例如用户要找美国宠物用品经销商，Claude 应该直接调用 `company_lead_generation`，而不是每次自己组合几十个浏览器动作。LeadPilot 应当把成熟业务流程封装好。

**第二：数据采集和数据分析分离。**

LeadPilot 负责尽可能准确地获取数据，并保存原始来源、结构化字段和执行记录。Claude 负责判断数据价值、识别商业机会、分析目标客户和组织最终结果。

**第三：MCP 不只是暴露 Playwright。**

真正有价值的是把 LeadPilot 的完整业务流程暴露给外部 Agent。浏览器工具只是基础能力，工作流才是产品价值。

**最终建议：先把六个核心获客工作流做扎实，再围绕每个工作流开发 Skill 和 MCP 接口。这样 LeadPilot 才不是一个简单的浏览器 MCP 插件，而是一套真正可被 Claude、Codex 调用的本地获客自动化软件。**