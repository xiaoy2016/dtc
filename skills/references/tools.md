# 智客 DTC MCP 工具参考（zhike-dtc server）

> **事实源（对齐纪律）**：工具面以代码为唯一事实源——`client/mcp/server/`（内嵌 HTTP MCP，唯一 server 实现）与 `client/mcp/api/`（工具注册表）。本文件的「全景索引」由注册表实测导出，**任何情况下文档不得少列代码已有的工具**（代码不能越过文档，文档也不能漏掉代码）。
>
> **工具数（实测 2026-12-07）**：stdio **40** / HTTP **47**（HTTP 多 7 个：health / app_info / ext_open / ext_close / schedule_set / schedule_toggle / schedule_run_now）。全部返回 JSON 文本，业务错误以 `isError: true` + 中文错误消息返回。列表类统一 `{items, count}`（v17.1）。
>
> **调用纪律**：先按 §「工具全景索引」确认工具存在于你要走的通道（stdio 直连无 `zhike_ext_*` 采集闭环、无 health/app_info），再查下方「常用工具详述」的参数契约；参数拿不准一律回查代码 `inputSchema`。

## 工具全景索引（48 全量，参数摘要）

| 域 | 工具 | 通道 | 参数摘要 | 详述 |
|---|---|---|---|---|
| 统计 | `zhike_stats` | 双 | 无 | ✅ |
| 统计 | `zhike_analytics_funnel` | 双 | 无；评论阶段/线索状态分布+两级转化率 | — |
| 统计 | `zhike_analytics_trend` | 双 | `days`(1~90,默认7) | — |
| 统计 | `zhike_analytics_platform` | 双 | 无；按平台聚合总数/导入数/均分 | — |
| 统计 | `zhike_daily_report` | 双 | `days`(1~30,默认1)；落盘 Markdown | — |
| 导出 | `zhike_export_leads_csv` | 双 | `outPath`(可选) | — |
| 导出 | `zhike_dataset_export` | 双 | `taskId`(必填), `outPath`(可选) | — |
| CRM 线索 | `zhike_list_leads` | 双 | `status`/`grade`/`keyword`/`limit` | ✅ |
| CRM 线索 | `zhike_get_lead` | 双 | `id` | ✅ |
| CRM 线索 | `zhike_create_lead` | 双 | `name`,`source` 必填 + 可选字段 | ✅ |
| CRM 线索 | `zhike_update_lead` | 双 | `id` 必填 + 可选字段/策略 | ✅ |
| CRM 线索 | `zhike_add_followup` | 双 | `leadId`,`note`,`nextAt?` | ✅ |
| CRM 线索 | `zhike_update_strategy_step` | 双 | `leadId`\|`commentLeadId` 二选一 + `stepIndex`/`status` | ✅ |
| 评论线索 | `zhike_write_comment_leads` | 双 | `leads[]`, `source?` | ✅ |
| 评论线索 | `zhike_list_comment_leads` | 双 | `stage`/`platform`/`limit` | ✅ |
| 评论线索 | `zhike_update_comment_lead` | 双 | `id` + `stage`/话术/策略 | ✅ |
| 评论线索 | `zhike_import_comment_lead` | 双 | `id` + `grade?`/`phone?` | ✅ |
| 诊断 | `zhike_db_info` | 双 | 无 | ✅ |
| 诊断 | `zhike_health` | **HTTP** | 无；dbOk/运行时长 | — |
| 诊断 | `zhike_app_info` | **HTTP** | 无；版本/平台/库路径 | — |
| 诊断 | `zhike_trace` | 双 | `leadId`\|`taskId`\|`datasetId` 三选一 | — |
| 采集桥 | `zhike_ext_status` | 双* | 无；listening/port/connected/tokenHint | — |
| 采集桥 | `zhike_ext_tabs` | 双* | 无；http(s) 标签列表 | — |
| 采集桥 | `zhike_ext_open` | **HTTP** | `url` | — |
| 采集桥 | `zhike_ext_close` | **HTTP** | `tabId` | — |
| 采集桥 | `zhike_ext_snapshot` | 双* | `tabId?`/`settleMs?`；页面结构 | — |
| 采集规则 | `zhike_rule_set` | 双* | `rule`(对象) | — |
| 采集规则 | `zhike_rule_list` | 双* | 无 | — |
| 采集任务 | `zhike_ext_task_run` | 双* | `ruleId`\|`rule` 二选一 + `urls?` | — |
| 采集任务 | `zhike_task_status` | 双* | `taskId` | — |
| 采集任务 | `zhike_task_list` | 双* | `limit?` | — |
| 采集任务 | `zhike_task_retry` | 双* | `taskId` | — |
| 采集任务 | `zhike_task_pause` | 双* | `taskId` | — |
| 采集数据 | `zhike_dataset_list` | 双* | `taskId?`/`limit?` | — |
| 调度 | `zhike_schedule_list` | **HTTP** | 无 | — |
| 调度 | `zhike_schedule_set` | **HTTP** | `id?`/`name`/`kind`/`cronExpr`/`payload?` | — |
| 调度 | `zhike_schedule_toggle` | **HTTP** | `id`/`enabled` | — |
| 调度 | `zhike_schedule_run_now` | **HTTP** | `id` | — |
| 飞轮 | `zhike_snapshot_save` | 双 | `platform`/`sourceUrl` 必填 + 可选 | ✅ |
| 飞轮 | `zhike_snapshot_list` | 双 | `campaignId`/`platform`/`taskId`/`limit` | ✅ |
| 飞轮 | `zhike_assess_conversion` | 双 | `leadId`\|`commentLeadId`\|`subjectRef` 三选一 + `verdict` | ✅ |
| 飞轮 | `zhike_create_action_task` | 双 | `title` 必填 + 可选挂接 | ✅ |
| 飞轮 | `zhike_list_action_tasks` | 双 | `status`/`campaignId`/`leadId` | ✅ |
| 飞轮 | `zhike_update_action_task` | 双 | `taskId`/`status`；done\|skipped 必带 `result` | ✅ |
| 飞轮 | `zhike_record_experience` | 双 | `category`/`pattern`/`lesson` 必填 | ✅ |
| 飞轮 | `zhike_list_experience` | 双 | `category`/`campaignId`/`minConfidence` | ✅ |
| 飞轮 | `zhike_campaign_upsert` | 双 | `goal` 必填 + `campaignId?`/`platforms?`（意图建档/更新，返回 campaignId） | — |
| 飞轮 | `zhike_campaign_list` | 双 | `status?`/`limit?`（意图列表） | — |

> `双*` = 工具在两侧都注册，但 stdio 直连（`server.mjs`）**无浏览器桥**，`zhike_ext_*` / `rule_*` / `task_*` / `dataset_*` 采集闭环工具调用会返回「需客户端在线桥」的可读错误；真正可用的采集通道只有 HTTP（bridge.mjs）。`zhike_ext_open/close`、`zhike_health`、`zhike_app_info`、4 个 `schedule_*` 仅 HTTP 有。
>
> 上表「详述」列标 ✅ 的工具在下方有完整参数契约；标 — 的工具参数以代码 `inputSchema` 为准（摘要已列关键参数），这是文档不能越过代码的边界。

### 补：索引中标 — 的工具参数契约（摘要级，权威以代码为准）

- **`zhike_analytics_funnel`**：无参数。返回评论线索阶段分布、CRM 状态分布、评论→线索与线索→成交转化率。
- **`zhike_analytics_trend`**：`days`(1~90，默认 7)，按天聚合新增线索数。
- **`zhike_analytics_platform`**：无参数。按平台聚合评论线索总数/已导入/平均意向分，按总数降序。
- **`zhike_daily_report`**：`days`(1~30，默认 1)。返回 Markdown 全文并落盘 `exports/reports/<日期>.md`。
- **`zhike_export_leads_csv`**：`outPath`(可选，默认 `exportDir/leads-<时间戳>.csv`)。导出未合并线索为 CSV。
- **`zhike_dataset_export`**：`taskId`(必填)、`outPath`(可选)。导出数据集为 CSV（UTF-8 BOM）。
- **`zhike_health`**：无参数。返回 `dbOk` + 运行时长。**指挥前必查**。
- **`zhike_app_info`**：无参数。返回版本/平台/库路径。
- **`zhike_trace`**：`leadId`/`taskId`/`datasetId` 三选一。串联线索↔数据集↔任务↔规则↔审计，判定采集通道。
- **`zhike_ext_status`**：无参数。`listening`/`port`/`connected`/`tokenHint`。
- **`zhike_ext_tabs`**：无参数。`{items,count}`，items=`[{id,title,url}]`，不含 chrome:// 特权页。
- **`zhike_ext_open`**：`url`(http(s) 必填)。开页等 complete 后返回 `tabId`。
- **`zhike_ext_close`**：`tabId`(必填)。
- **`zhike_ext_snapshot`**：`tabId?`/`settleMs?`(默认 4000)。返回 `{title,url,anchorsSample,topSelectors}` 供写规则；v17.2 起 `topSelectors[]` 每项含 `sample`（单元素文本 ≤120 字符），用它校准 itemSelector/fields，不再盲猜。
- **`zhike_rule_set`**：`rule` 对象：`{name,startUrls,itemSelector?,fields:[{name,selector,attr?}],pagination?,limits?}`；同 id 保存 version+1。返回 `{id,version}`。
- **`zhike_rule_list`**：无参数。`{items,count}`。
- **`zhike_ext_task_run`**：`ruleId`\|`rule` 二选一 + `urls?`(数组覆盖)。立即返回 `taskId` + `estimatedSeconds`（URL 数×(settleMs+1500ms) 粗估，不含翻页）后台执行。
- **`zhike_task_status`**：`taskId`(必填)。任务进度 + 每 URL 条目明细（`pending|ok|failed|skipped`）；`skipped>0` 表示全被去重；v17.2 起含 `pagesVisited`/`paginates` 翻页深度，区分「多页采满」与「单页凑满」。
- **`zhike_task_list`**：`limit?`(默认 50)。`{items,count}`。
- **`zhike_task_retry`**：`taskId`(必填)。failed/skipped（暂停中断）条目重置 pending 续跑（断点续采）。
- **`zhike_task_pause`**：`taskId`(必填)。置 Paused；同进程在下一个 extract/click 前立即停止，跨进程下一轮循环前停止，已采部分保留。
- **`zhike_dataset_list`**：`taskId?`/`limit?`(默认 100)。`{items,count}`。
- **`zhike_schedule_list`**：无参数。`{items,count}`。
- **`zhike_schedule_set`**：`id?`/`name`/`kind`(`rpa-capture`\|`daily-report`)/`cronExpr`(`分 时 日 月 周`)/`payload?`(`rpa-capture` 的 payload=`{ruleId,urls?}`)。
- **`zhike_schedule_toggle`**：`id`/`enabled`(true\|false)。
- **`zhike_schedule_run_now`**：`id`(必填)。立即执行一次。

## 常用工具详述

## 统计

### zhike_stats
无参数。返回：
- `leads`：total / byStatus / byGrade / last7DaysNew（近 7 日新增，排除已合并记录）
- `commentLeads`：total / byStage
- `b2bCompanies`：total / byStatus（v20 起恒为 0，B2B 浏览域已删，字段保留兼容）
- `dbPath`：当前连接的 ops.db 路径

## CRM 线索（leads 表）

### zhike_list_leads
| 参数 | 类型 | 说明 |
| --- | --- | --- |
| status | enum | Following / Valid / Invalid / Appointed / Converted |
| grade | enum | A / B / C |
| keyword | string | 匹配 name / phone / demand（LIKE） |
| limit | number | 默认 20，最大 200 |

按 created_at 倒序，自动过滤已合并（merged_into 非空）记录。

### zhike_get_lead
参数 `id`（必填）。返回 `lead`（完整字段）+ `followups`（lead_followups 记录）+ `commentRefs`（关联的评论线索 id/平台/阶段）。

### zhike_create_lead
必填：`name`、`source`。可选：`phone`、`grade`（默认 B）、`demand`、`budget`、`status`（默认 Valid）、`nextFollowUp`、`suggestedReply`、`initialScore`。
- 手机号软去重：同手机号已有未合并线索时返回 `created: false` + `duplicateOf`，不建档。
- 新 id 前缀 `mcp-`。

### zhike_update_lead
必填：`id`。可选字段：`name`、`phone`、`grade`、`demand`、`budget`、`status`、`nextFollowUp`、`suggestedReply`、`initialScore`、`followUpStrategy`（v17.6+ 补写跟进策略对象，结构见 schema.md「FollowUpStrategy」；CRM 详情话术策略卡数据源）。至少提供一个，否则报错。

> **存量线索补策略**：早期写入或测试时未带策略的线索，前端详情看不到话术卡。用 `zhike_update_lead({id, followUpStrategy: {...}})` 或 `zhike_update_comment_lead({id, followUpStrategy: {...}})` 补写即可（走正规链路带审计）。批量回填参考项目 `scripts/backfill-strategies.mjs`。策略必须基于线索真实意向信号/评论内容定制，不套空模板。

### zhike_add_followup
必填：`leadId`、`note`。可选：`nextAt`（下次跟进时间）。
原子写入三处：`lead_followups` 新行、`follow_up_history` 追加（user=workbuddy）、`follow_up_count`+1；`nextAt` 同时更新 `next_follow_up`。
注：这是独立排期时间线（v17.6+ 与策略步骤执行态解耦），不因策略步骤勾选自动生成。

### zhike_update_strategy_step（v17.7）
回填跟进策略某一步的执行状态。**`leadId`（CRM 线索）与 `commentLeadId`（评论线索）必须二选一**；另必填 `stepIndex`（从 0 起）、`status`（`pending`/`done`/`skipped`）；可选 `result`（执行结果/实际话术/客户反馈）、`doneAt`（完成时间 ISO，不填用当前时间）。
- 单步原子改写策略 JSON，`operator` 固定 `workbuddy`；`status=pending` 清空 `doneAt`/`result`/`operator`（撤销完成）。
- 越界 stepIndex / 双 id / 无 id / 非法 status 均报错；无有效策略报错。
- 前端用户在详情卡勾选走 `bridge.lead.update`（operator=`user`），与本工具写同一份 JSON、互不冲突。

## 评论线索（comment_leads 表）

### zhike_write_comment_leads
WorkBuddy 分析原始评论后批量写入评论线索（同作者聚合 upsert）。必填：`leads`（非空数组，每条含 `platform`/`authorName`/`commentText`），可选每条 `intentScore`/`intentSignals`/`summary`/`suggestedReply`/`contentRef`/`datasetId`/`analysisNote`/**`followUpStrategy`（v17.6 跟进策略，一并提交）**；可选 `source:{taskId?,datasetId?}` 记录批次来源。
**采集分析纪律**：写评论线索时须一并生成 `followUpStrategy`（结构见 schema.md），不要分两次提交。聚合更新时策略以新值覆盖，与 `intent_score` 取最高分开处理。

### zhike_list_comment_leads
可选：`stage`（New/Replied/Messaged/Contacted/Imported/Discarded）、`platform`、`limit`。按 intent_score 倒序。
返回 v17.1 形状 `{items, count}`；每条记录含 `follow_up_strategy`（跟进策略对象或 null）。

### zhike_update_comment_lead
必填：`id`。可选：`stage`、`suggestedReply`、`suggestedDm`、`followUpStrategy`（v17.6 跟进策略对象）。
`followUpStrategy` 传入即覆盖该列；不传则保持原值。结构见 schema.md「FollowUpStrategy」。

### zhike_import_comment_lead
必填：`id`。可选：`grade`（默认 B）、`phone`。
转线索链路（同一事务）：
1. 已转（imported_lead_id 非空）→ 幂等返回既有 leadId
2. 补充的 phone 命中已有线索 → 不新建，直接挂指针到该线索
3. 否则新建 lead（source=`评论-<平台>`，demand 取 summary/comment_text，initial_score 取 intent_score，status=Following）
4. 评论线索 stage 推进为 Imported 并回写 `imported_lead_id`
5. **v17.6**：策略随行搬运——新建线索直接带 `follow_up_strategy`；手机号命中已有线索时，仅当目标该列为空才补写（不覆盖已有策略）

## B2B 企业线索（v20 已删除）

> `zhike_list_b2b_companies` / `zhike_import_b2b_company` 及 `b2b_companies` 表已于 2026-12-07 v20 主流程清理整体删除，勿再调用。B2B 线索并入 `comment_leads` / `leads` 常规链路。

## 诊断

### zhike_db_info
无参数。返回 `dbPath` + `tables`（库内全部表名）。找不到库文件时启动即报错并列出已探测路径。

---

## v17.8 Skill 飞轮域（8 工具，双侧同语义）

> 工具面现共 **48 个**（v22.2 重组：client/mcp/api 8 域注册表；v20 清理删除 B2B 2 工具 + list_comment_captures 1 工具；stdio 通道已退役，唯一 server = client/mcp/server/ 内嵌 HTTP）。
> 列表类统一返回 `{items, count}`（v17.1 契约）。

### zhike_snapshot_save / zhike_snapshot_list
- `snapshot_save`：必填 `platform` + `sourceUrl`；可选 `sourceTitle`/`sourceType`/`taskId`/`datasetId`/`ruleId`/`campaignId`/`contentSample`/`contentCount`/`snapshotJson`/`capturedAt`。返回 `{snapshotId, created:true}`。
- `snapshot_list`：按 `campaignId`/`platform`/`taskId` 过滤，`limit` 默认 50。返回 `{items, count}`。

### zhike_assess_conversion
**`leadId` / `commentLeadId` / `subjectRef` 三选一**（v18.1 T1：`subjectRef` = URL/snapId/dsId 内容主体，可在写线索**之前**判断并留痕）；必填 `verdict`（convert/hold/discard）；可选 `score`/`criteriaVersion`（默认 v1）/`signals`/`evidence`/`excludedReasons`/`note`/`campaignId`。判断口径见 `references/conversion-criteria.md`。

### zhike_create_action_task / zhike_list_action_tasks / zhike_update_action_task
- `create_action_task`：必填 `title`；可选 `instruction`/`campaignId`/`leadId`/`commentLeadId`/`strategyStepIndex`/`channel`/`priority`（high/normal/low）/`sourceSnapshotId`/`dueAt`。状态恒为 `pending`，created_by=workbuddy，assigned_to=user。
- `list_action_tasks`：按 `status`/`campaignId`/`leadId` 过滤，返回 `{items, count}`。
- `update_action_task`：必填 `taskId` + `status`（pending/in_progress/done/skipped）；`done`/`skipped` **必须带 `result`**；`pending` 撤销清空 result/feedback/completedAt。用户也可在执行台 UI 操作（同表同源）。

### zhike_record_experience / zhike_list_experience
- `record_experience`：必填 `category`（source/judgment/script/task/timing）+ `pattern` + `lesson`；可选 `campaignId`/`round`/`platform`/`verdict`/`confidence`(0~1)/`evidenceRefs`。
- `list_experience`：按 `category`/`campaignId`/`minConfidence` 过滤，按 confidence 倒序，默认 10 条。**每轮开工第一步读它。**
