---
name: zhike-leads
description: 智客 DTC 客户端全域操作 skill（WorkBuddy 版），一项技能覆盖项目全部能力域：① 社媒获客循环（评论线索筛选/话术/转线索/跟进/策略回填）② 社媒采集编排（浏览器扩展桥 + 规则 + 后台任务 + 数据集）③ 飞轮闭环（快照 / 转化判断 / 行动任务 / 经验回流）④ 区域获客意图拆解（国内/东南亚/欧洲/美国）⑤ 定时调度与无人值守（cron 采集 / 日报）⑥ 统计分析与导出（漏斗 / 趋势 / 平台分布 / CSV / 日报落盘）⑦ 系统诊断（health / db_info / app_info）。当用户提到 获客/线索/智客/评论线索/采集/调度/定时任务/日报/统计/漏斗/导出/诊断/启动智客，或给出获客意图需按区域拆解平台规划时使用。对接本地智客 DTC 系统（MCP zhike-dtc → ops.db）。不用于与本项目无关的话题。
---

# 智客 DTC 全域能力（zhike-leads）

**架构链路**：WorkBuddy → 本 skill → MCP（zhike-dtc，内嵌 HTTP，48 个 `zhike_*` 工具 × 8 能力域）→ 智客应用 ops.db（SQLite WAL）。
线索由智客应用挖掘引擎产生（**社媒评论挖掘**为主，经本地 Chrome 扩展只读采集）；本 skill 是客户端唯一操作面，覆盖从采集、转化、跟进到调度、统计、导出的全链路，并以 v17.8 飞轮把「快照 → 判断 → 线索 → 策略 → 行动任务 → 经验回流」串成可复利闭环。

## 0. 能力地图（48 工具 × 8 域，先定位域再选工具）

| 能力域 | 工具（数） | SOP 入口 | 典型指令 |
|---|---|---|---|
| CRM 线索 | `zhike_list/get/create/update_lead`、`zhike_add_followup`、`zhike_update_strategy_step`（6） | §3 | "看下高意向线索" / "给张三记跟进" |
| 评论线索 | `zhike_write/list/update/import_comment_lead`（4） | §3 ③④ | "把这条评论转成线索" |
| 社媒采集 | `zhike_ext_status/tabs/open/close/snapshot`、`zhike_rule_set/list`、`zhike_ext_task_run`、`zhike_task_list/status/retry/pause`、`zhike_dataset_list/export`、`zhike_trace`（15） | §3A | "去 YouTube 采集 XX 评论区" |
| 飞轮闭环 | `zhike_snapshot_save/list`、`zhike_assess_conversion`、`zhike_create/list/update_action_task`、`zhike_campaign_upsert/list`、`zhike_record/list_experience`（10） | §3B | "复盘上轮采集，沉淀经验" |
| 定时调度 | `zhike_schedule_list/set/toggle/run_now`（4） | §3D | "每天早 9 点自动采小红书" |
| 统计分析 | `zhike_stats`、`zhike_analytics_funnel/trend/platform`（4） | §3D | "这周获客漏斗怎么样" |
| 导出 | `zhike_export_leads_csv`、`zhike_daily_report`（2） | §3D | "导出全部线索 CSV" / "生成今日日报" |
| 系统诊断 | `zhike_health`、`zhike_db_info`、`zhike_app_info`（3） | §1 连通检查 | "客户端状态正常吗" |

调任何工具前先查 [references/tools.md](references/tools.md) 全景索引确认参数；字段与枚举见 §4。

## 1. 连通检查（开工第一步，三级降级）

1. **MCP 可用？** `zhike_*` 工具已在会话中 → 直接进入第 2 步。
2. **不可用？** 说明 MCP server 已注册（`~/.workbuddy/mcp.json` 的 zhike-dtc）但本会话未激活：提示用户在 WorkBuddy 连接器管理页信任/启用 `zhike-dtc` 后重开会话。
3. **仍不可用？** 跑冒烟定位，把输出原样报给用户：
   ```bash
   node skills/scripts/mcp-http-smoke.mjs
   ```
   （health 连通 / 工具列表 / 采集桥状态；任一 FAIL 按输出定位：客户端未启动 / 端口文件缺失 / 扩展桥未连）

**数据库自动探测**：生产 `~/Library/Application Support/智客 DTC/ops.db`、开发 `~/Library/Application Support/Electron/ops.db`；都找不到时启动一次应用生成（见第 2 步），或设 `ZHIKE_DB_PATH` 指向 ops.db。

## 2. 应用生命周期（挖掘引擎需要应用运行）

一律先用脚本判断再动作，Agent 环境下 `start` 用后台执行方式保持存活：

```bash
bash skills/scripts/zhike-app.sh status   # 先看状态
#   start / start:web / stop / open / quit / logs（详见脚本头注释）
```

开发命令（项目根 /Users/ttsaite/Desktop/小Y智客）：`npm test`（vitest）、`npm run typecheck`。

**脚本清单**（`skills/scripts/`）：
- `mcp-http-smoke.mjs` — 连通诊断 3 步（health/工具列表/采集桥，即 doctor）；
- `seed-demo.mjs` — 演示数据种子（默认 dry-run，`--apply` 落库，幂等，全部「演示·」前缀；空库时先跑）；
- `daily-report.mjs` — ⚠️ 已过时（stdio 退役），日报现走 `zhike_daily_report` 工具 / 调度任务；
- `zhike-e2e.mjs` — ⚠️ 已过时（stdio 退役，待迁 HTTP 面）；
- `rpa-collect.mjs` — 一键调度扩展桥采集（v18.1 已改写 ext_* 链路）；
- `mcp-smoke.mjs` — ⚠️ 已过时（stdio 退役）；
- `zhike-app.sh` — 应用生命周期。

## 3. 社媒获客循环（核心工作流）

**评论线索五阶段**：`New 待处理 → Replied 已回复 → Messaged 已私信 → Contacted 已触达 → Imported 已转入`（Discarded=丢弃）。

> **v17.6 跟进策略纪律**：WorkBuddy 分析采集内容、写入评论线索时（`zhike_write_comment_leads` 的 `leads[]` 每项，或补写 `zhike_update_comment_lead`），**必须一并提交 `followUpStrategy`**——一份结构化跟进剧本（意向研判 + 分阶段节奏 + 下次动作，结构见 `references/schema.md`）。策略随评论线索落库、导入 CRM 时自动搬运，点击线索详情即可查看。不要先写线索再补策略，也不要只写话术不写策略。

| 步 | 动作 | 工具 | 要点 |
|---|---|---|---|
| ① 盘库 | 总览各域计数与近 7 日新增 | `zhike_stats` | 先拿全景再动手 |
| ② 筛 | 按意向分倒序取评论线索（可按 platform/stage 过滤） | `zhike_list_comment_leads` | 关注高 intent_score 的 New 阶段 |
| ③ 磨 | 写建议话术 + **生成跟进策略**并回写 | `zhike_update_comment_lead`（suggestedReply/suggestedDm/followUpStrategy） | 话术具体可发；策略按 schema.md「FollowUpStrategy」结构生成（意向研判+分阶段节奏+下次动作），与线索一并提交 |
| ④ 转 | 用户确认后转 CRM 正式线索 | `zhike_import_comment_lead` | 同事务幂等：已转返回原 id；补充 phone 命中旧线索则挂指针 |
| ⑤ 跟 | 记跟进、约下次动作；按策略执行回填步骤 | `zhike_add_followup`（+nextAt）+ `zhike_update_strategy_step`（v17.7） | add_followup 记时间线（user=workbuddy）；策略某步已执行/跳过时用 update_strategy_step 回填 status/result，两处刻意解耦 |
| ⑥ 报 | 获客日报 | `zhike_stats` + 各 list | 口径见第 5 节 |

**B2B 域已删**（v20 清理）：`zhike_list_b2b_companies` / `zhike_import_b2b_company` 与 b2b_* 表已移除，B2B 线索并入 `comment_leads` / `leads` 常规链路。

**CRM 线索池直查**：`zhike_list_leads`（status/grade/keyword）→ `zhike_get_lead`（详情+跟进史+评论关联）；手工建档 `zhike_create_lead`（手机号软去重，重复返回 duplicateOf 不建档）；改状态/分级 `zhike_update_lead`。

## 3A. 社媒采集编排循环（扩展桥：WorkBuddy 指挥本地 Chrome 扩展）

> **使用前提（v22.1，先读再动手）**：采集动作依赖目标平台的**登录态**。用户必须**事先**在智客专用浏览器（CfT 实例，profile：`<userData>/chrome-collect-profile`）里完成各社媒平台（YouTube / TikTok / 抖音 / 小红书 / B站 等）的登录。执行动作前若发现目标平台未登录，**停下并提醒用户先完成登录再执行**，不得绕过（与下方合规红线一致）。

**使用说明时序图（用户视角）**：

```mermaid
sequenceDiagram
    participant U as 用户
    participant W as WorkBuddy(skill)
    participant C as 智客客户端+扩展
    participant P as 社媒平台

    U->>U: ① 事先在专用浏览器登录各社媒平台
    W->>U: ② 下发获客意图（意图+怎么做）
    W->>W: ③ 创建执行动作（平台+捉取什么）
    W->>C: ④ 执行前检查：扩展在线 + 目标平台登录态
    alt 平台未登录
        W->>U: ⑤a 提醒：请先在专用浏览器登录该平台
        W->>W: ⑤a' 回写动作任务：status=skipped + result=失败原因（平台未登录）
        U->>U: 用户登录后，在执行台点「重试」回到待执行
        W->>C: 重新执行 ④
    else 平台已登录
        W->>C: ⑤b 下发采集任务（ruleId/urls）
        C->>P: 只读捉取（评论/帖子 DOM 提取）
        P-->>C: 返回内容
        C-->>W: dataset 结果
        W->>W: ⑥ 判断转化→写线索→回写执行结果
        W->>U: ⑦ 执行台可见进度与结果
    end
```

> **v18.1 重写**：旧 RPA 工具链（`zhike_rpa_start/status/comments/accounts_*`、`zhike_screenshot`、`zhike_ocr_recognize`）已于 2026-12-06 架构改造中**全部删除**，唯一采集通道改为「本地 Chrome 扩展 + WebSocket 桥」。按旧文档调用第一个工具就会报「工具不存在」——不要用旧工具。
>
> 架构：客户端启动 → 内嵌 MCP HTTP（5177~5186）+ 浏览器桥（`:8765/ws`）。本 skill 经 `client/mcp/bridge/bridge.mjs`（stdio⇄HTTP）指挥客户端，采集由扩展只读注入 DOM 完成，大脑（规则/打分/话术/决策）在 WorkBuddy。

**指挥前置检查**：`zhike_health`（dbOk，HTTP 通道）→ 确认客户端在线 → `zhike_ext_status`（扩展桥连接态）。

**采集循环（选源→建规则→跑任务→读结果→转线索）**：

| 步 | 动作 | 工具 | 要点 |
|---|---|---|---|
| L0 | 前置检查 | `zhike_health` + `zhike_ext_status` | db 不可用 / 扩展未连接即停，明确报给用户；**目标平台未登录（snapshot 见登录墙）即提醒用户先登录，登录前不执行** |
| L1 | 校准目标页 | `zhike_ext_snapshot`（可选） | 读当前页结构（title/anchors/selectors），供生成采集规则；懒加载页靠 settleMs 缓冲 |
| L2 | 建/存规则 | `zhike_rule_set` | 规则含 itemSelector/fields/pagination/limits；`zhike_rule_list` 查已存规则 |
| L3 | 下发采集任务 | `zhike_ext_task_run`（ruleId 或内联 rule + urls） | **立即返回 taskId，后台执行**；断点续采复用未收口任务 |
| L4 | 盯进度 | `zhike_task_status`（轮询）→ `zhike_dataset_list` | status=Done/Failed 收口；读 dataset 记录即采集结果 |
| L5 | 转化判断 | `zhike_assess_conversion`（subjectRef） | 写线索**之前**对内容留痕（v18.1 T1，三选一主体）；verdict=convert 再写线索 |
| L6 | 接线索循环 | `zhike_write_comment_leads`（带策略）→ 接 §3 / §3B | 磨话术 → 转线索 → 建行动任务 → 跟进 |
| L7 | 收尾 | 日报（见第 5 节）+ `zhike_snapshot_save` 留来源 | 来源/快照/判断/任务四链可查（§3B F8） |

**纪律**：采集只读（扩展 executeScript 只提取 DOM，不填表不点提交不注入路由改写）；翻页/滚动受 `limits.maxItems`/`maxClicks` 预算约束；内容按 dedup_key 去重。

**翻页点击红线（D17，代码已强制守卫）**：`pagination.selector` 必须是真正的"下一页/加载更多"导航元素。扩展侧 `pagination-guard.js` 对点击目标做 fail-closed 校验——提交/重置按钮、`<form>` 内元素、带 `onclick` 等内联事件、`javascript:`/`data:` 伪协议、未命中翻页语义（`next`/`下一页`/`加载更多`/箭头等）的元素**一律拒绝并报错**。因此写规则时 selector 要指向有翻页语义的元素（如 `.pagination-next`、`a[rel=next]`、"加载更多"按钮），指向"提交""立即下单"等元素会被安全拦截——这是保护，不是 bug，不要试图绕过。无 selector 的 `scroll` 模式走滚动翻页，不涉及点击。

**合规红线（v17.4 固化）**：命中验证码 / 登录墙 / 安全验证 → **立即停止**；换公开源或请用户人工过验证。禁止绕过、禁止自动化破解、禁止借用账号池规避风控。

**用户配合点（人机协作边界）**：
- 扩展连接：Chrome 安装并启用本地 MV3 扩展，`zhike_ext_status` 显示已连接；
- **事先登录（v22.1）**：执行采集动作前，用户需已在专用浏览器登录目标社媒平台；未登录 → WorkBuddy 停下提醒"请先登录该平台再执行"，**不执行、不绕过**；
- **未登录的处置（v22.1，三步必做）**：① 会话中明确告知用户"该平台未登录，本次采集未执行"；② 回写动作任务 `zhike_update_action_task`（status=`skipped`，result=失败原因，如"平台未登录：YouTube"）；③ 用户登录后在执行台点该动作的「**重试**」（回 pending）再重新执行；
- 登录/验证码：目标站要求登录或弹验证码时**不要绕过**，明确请求用户在本地浏览器完成后重跑任务；
- 其余调度（校准/建规则/跑任务/轮询/读结果/判断）全程无需用户。

**实战排查**：任务采集 0 条时——① `zhike_ext_status` 确认扩展在线；② `zhike_ext_snapshot` 看页面结构是否变化（选择器失配需重建规则）；③ 懒加载评论流确认规则 `settleMs` 已设（默认 4000，clamp 4000~15000）；④ 命中登录墙/验证码即停下请求用户操作，不反复撞墙。

**冒烟/回归脚本**（scripts/）：
- `mcp-http-smoke.mjs`：桥接链路冒烟（health / 工具列表 / 采集桥状态）——**每次会话指挥前跑一遍**
- `mcp-smoke.mjs`：⚠️ 已过时（stdio 退役，HTTP 面冒烟用 mcp-http-smoke.mjs）
- `zhike-e2e.mjs`：⚠️ 已过时（stdio 退役，待迁 HTTP 面）
- `rpa-collect.mjs`：一键调度扩展桥采集任务（`--rule <ruleId> --urls "url1,url2"`，文件名历史遗留，v18.1 已改写为 ext_* 链路；前置需 WorkBuddy 先用 snapshot+rule_set 建规则）

## 3B. Skill 驱动飞轮闭环（v17.8，用户硬约束：社媒找 10 个 MES/大屏工厂，不走招标站）

> 主链：读经验 → 选源下快照 → 采集 → 逐条判断转化 → 写线索+策略(v17.6) → 策略步骤建行动任务 → 用户执行改状态 → 读结果分析 → 写经验 → 下一轮。
> 详细设计见项目 `docs/工作流/spec/v17.8-Skill驱动飞轮闭环.md`；数据源/判断口径见 `references/sources.md`、`references/conversion-criteria.md`。
>
> **职责红线（用户拍板，ADR-0024）**：线索跟进策略、行动任务与外部跟进动作的设计/触发权归 WorkBuddy。DTC 客户端**不自动创建跟进任务**，也**不代用户执行外部动作**（发消息 / 加好友 / 发邮件 / 发评论 / 点赞 / 提交表单 / 点互动）。`zhike_create_action_task` 是唯一创建入口（status=`pending`，`created_by=workbuddy`，`assigned_to=user`）；任务里的“动作”是给用户的执行指令，不是客户端自动执行。F6 只回写执行状态与结果并事务回填策略步骤；F7 经验回流由 WorkBuddy 读结果后写入。任何“自动建跟进任务 / 自动发消息”能力必须先在 `docs/架构决策记录.md` 立 ADR 并同步本 Skill，不得代码先行。

| 步 | 动作 | 工具 | 要点 |
|---|---|---|---|
| F0 | 读上轮经验 | `zhike_list_experience({category:'source'/'judgment', minConfidence:0.6})` | 本轮选源与任务质量必须带入 |
| F1 | 选源 + 快照 | `zhike_ext_snapshot` → `zhike_rule_set` → `zhike_ext_task_run` → `zhike_snapshot_save` | `sourceUrl` 必填；样本入 `contentSample`；只走社媒/搜索发现，**排除招标网站** |
| F2 | 采集 | `zhike_task_status` 轮询 → `zhike_dataset_list` | 撞验证码/登录墙即停，明确请求用户操作，不绕 |
| F3 | 判断转化 | `zhike_assess_conversion`（**subjectRef 内容主体**）| v18.1 T1：判断在写线索**之前**，用 `subjectRef`（URL/snapId/dsId）三选一主体留痕；按 conversion-criteria v1 打 4 类信号分；verdict=convert/hold/discard；排除项留痕 |
| F4 | 写线索+策略 | `zhike_write_comment_leads`（带 `followUpStrategy`）| 沿用 §3 纪律，策略与线索一并提交；verdict=convert 的才写 |
| F5 | 建行动任务 | `zhike_create_action_task` | 挂 `leadId`/`commentLeadId`/`strategyStepIndex`/`sourceSnapshotId`；用户可在执行台看到。**动作格式纪律（v22.1，工具已强制 channel 必填）**：每个动作必须是「**平台 + 捉取什么**」（例：YouTube 评论采集：搜索"冻干设备"相关视频评论区需求）；**执行细节（怎么滚动/翻页/扫码/点按钮）不写入任务**——那是插件执行器的实现，不是用户关注点 |
| F6 | 用户执行 | 执行台 UI 或 `zhike_update_action_task` | `pending→in_progress→done/skipped`；done 必带 result；**skipped 记失败原因（如平台未登录），执行台可一键「重试」回 pending 重跑**；反馈填 feedback。**v18.1 T2：任务 done/skipped 自动回填对应策略步骤 status+result（返回 `strategyStepBackfilled`），撤销/重试 pending 复位；无需再单独调 update_strategy_step** |
| F7 | 回流经验 | `zhike_record_experience` | 每轮至少 1 条；source/judgment/task 三类跨轮累计覆盖；confidence 按实证给 |
| F8 | 溯源核对 | `zhike_trace` + `zhike_snapshot_list` | 来源/快照/任务/线索四链可查 |

**测试任务**：campaign=`fy-mes-dashboard-10`，找 10 个对 MES/大屏有采购需求的工厂；只从 Google（发现入口）/YouTube/TikTok/抖音留言内容找，不走招标站。采不够就诚实报数量与原因，不虚构。

**新增 8 工具**（v17.8 引入，v20 清理 + v22.2 重组后当前全量 48 工具）：`zhike_snapshot_save`、`zhike_snapshot_list`、`zhike_assess_conversion`、`zhike_create_action_task`、`zhike_list_action_tasks`、`zhike_update_action_task`、`zhike_record_experience`、`zhike_list_experience`。参数见 `references/tools.md`。

## 3C. 区域获客指引与意图拆解（v22.1：先拆区域和平台，再动手）

> 用户给一条获客意图（"去 YouTube 找 FDE 需求线索""帮我找东南亚食品工厂"），**不要直接开跑**——先按区域能力拆解成规划，再逐平台执行。完整平台矩阵与四区域（国内/东南亚/欧洲/美国）获客指引见 **[references/regions.md](references/regions.md)**。

**拆解流程（意图 → 规划指引 → 执行动作）**：

| 步 | 动作 | 要点 |
|---|---|---|
| R1 | 识别区域 | 国内 / 东南亚 / 欧洲 / 美国 / 全球；意图未指明就先问用户，不猜 |
| R2 | 查 regions.md 选平台 | 每区域主平台不同（国内=抖音/小红书/知乎/B站；东南亚=TikTok/FB Groups；欧洲=LinkedIn/YouTube；美国=LinkedIn/YouTube/Reddit），**选 1~3 个，不超 3 个** |
| R3 | 生成规划指引写入意图 | 每平台一行「平台 + 捉取什么」，整体作为 goal 传 `zhike_campaign_upsert` → **执行台"怎么做"块逐行可见，这就是给用户的规划指引** |
| R4 | 按平台建执行动作 | 每平台一个 `zhike_create_action_task`（channel 必填=平台；title=平台+捉取什么；执行细节不写） |
| R5 | 登录前置 + 时段排期 | 该平台已在专用浏览器登录才开始；未登录先提醒用户（§3A 时序图）；跨时区区域（美国）按当地活跃时段换算排期 |

**区域速查**：国内→中文关键词、风控最严；东南亚→Facebook 公开群采购帖价值最高、容错当地语；欧洲→GDPR 红线只采公开内容；美国→Reddit 真实痛点 + 北京时间夜间跑美区时段。细节一律查 regions.md，不要凭记忆。

## 3D. 调度无人值守、统计与导出（运维三域）

**定时调度**（`zhike_schedule_list/set/toggle/run_now`）：无人值守 =「客户端常驻 + 调度器 cron 到点跑」。典型：每日 09:00 采集指定规则 + 获客日报。纪律：
- 改排程前先 `zhike_schedule_list` 看现有条目，避免叠加重复任务；
- `toggle` 关闭长休眠任务而非 `set` 删库重写；
- `run_now` 用于验证任务内容（立即跑一次），验证完看日报/dataset 收口。

**统计分析**（`zhike_stats` + `zhike_analytics_funnel/trend/platform`）：全景计数用 stats；漏斗转化（stage 流转）用 funnel；按天趋势用 trend；平台分布用 platform。汇报口径见 §5，只给关键行。

**导出**（`zhike_export_leads_csv`、`zhike_dataset_export`）：CSV 只落 `userData/exports/` 白名单目录（服务端强制，出目录会被拒）；日报走 `zhike_daily_report` 或调度任务（§3D 调度）。

## 4. 字段与枚举（写错即错，写前必查）

- lead.status：Following / Valid / Invalid / Appointed / Converted（Valid 有效→Appointed 已预约→Converted 已成交）
- grade：A / B / C ｜ 评论阶段：New / Replied / Messaged / Contacted / Imported / Discarded ｜ B2B 状态：New / Imported / Ignored
- 质量标签（verified/pending）与状态机正交，勿混用
- 完整字段语义：[references/schema.md](references/schema.md)；工具参数：[references/tools.md](references/tools.md)（含 **48 全量工具全景索引**，调任何工具前先在此确认参数）
- 采集十步详版 / 异常分支表 / 平台 pack（YouTube）：[references/collect-sop.md](references/collect-sop.md)
- **区域获客指引与平台能力矩阵**（国内/东南亚/欧洲/美国）：[references/regions.md](references/regions.md)——拆解获客意图前必读

## 5. 汇报口径

向用户汇报只给关键行：**名称 / 平台 / 意向分 / 需求摘要 / 当前阶段 / 建议下一步动作**。不整包倾倒 JSON；日报给出总数、高意向 TOP3、今日已转/已跟、待办（next_follow_up 到期项）。

## 6. 纪律红线

1. **不虚构**：任何线索数据必须来自工具返回；查询为空就说空，不编造。
2. **写入前确认**：create/import/update/followup 一律先向用户复述关键参数（名称/来源/枚举值/去向），确认后执行；import 幂等可说明"重复执行无害"。
3. **枚举合法**：非法枚举会被 server 拒绝；拿不准先查 §4 或 tools.md。
4. **不再考虑权限**（用户决策 2026-12-04）：本地直连不做鉴权改造；数据不出本机。
