# 智客 DTC 数据 Schema（ops.db / SQLite，WAL 模式）

数据库文件：Electron userData 下的 `ops.db`。生产路径 `~/Library/Application Support/智客 DTC/ops.db`，开发模式 `~/Library/Application Support/Electron/ops.db`。可用环境变量 `ZHIKE_DB_PATH` 强制指定。

## leads — CRM 线索池（MCP 读写核心表）

| 列 | 类型 | 语义 |
| --- | --- | --- |
| id | TEXT PK | 应用生成或 `mcp-` 前缀 |
| name | TEXT NOT NULL | 客户名称 |
| phone | TEXT | 手机号（软去重键） |
| source | TEXT | 来源，如 小红书 / 抖音 / `评论-<平台>` / `B2B-<类型>` |
| grade | TEXT CHECK | A / B / C，默认 B |
| demand | TEXT | 需求描述 |
| budget | REAL | 预算 |
| status | TEXT CHECK | Following（跟进中）/ Valid（有效）/ Invalid（无效）/ Appointed（已预约）/ Converted（已成交），默认 Valid |
| next_follow_up | TEXT | 下次跟进时间 |
| follow_up_count | INTEGER | 跟进次数 |
| follow_up_history | TEXT(JSON) | `[{date, content, user, nextFollowUp?}]` |
| is_customer_created | INTEGER | 是否已建客户档案 |
| from_capture_id | TEXT | 来源截图（获客域） |
| initial_score | INTEGER | 初始/意向评分 |
| suggested_reply | TEXT | AI 建议话术 |
| follow_up_strategy | TEXT(JSON) | v17.6 跟进策略（结构见下「FollowUpStrategy」），导入评论线索时从 comment_leads 搬运；空串=无策略 |
| quality | TEXT(JSON) | `{label, history, reviewHistory}`；label = pending/verified/excluded/duplicate/invalid-contact，与 status 状态机正交 |
| merged_into | TEXT | FR-E9 软合并指针，非空表示被并入主记录（列表默认过滤） |
| identity | TEXT(JSON) | 身份键（creditCode/websiteHost/phones/emails/nameNorm/regionNorm） |
| created_at / updated_at | TEXT | ISO 时间 |

## comment_leads — 社媒评论挖掘线索

| 列 | 语义 |
| --- | --- |
| platform / source_type | 平台；owned（自己作品下）/ public |
| author_name / author_key / author_user_id | 昵称（已标准化）/ 去重键 / 平台 userId |
| comment_text / comment_count | 评论内容 / 聚合计数 |
| intent_score / intent_signals(JSON) | 意向分（0-100）/ 命中的意向信号 |
| summary / suggested_reply / suggested_dm / hook | 摘要与话术建议 |
| follow_up_strategy | v17.6 跟进策略（结构见下），采集分析时与线索一并提交；导入 CRM 时搬到 leads |
| stage CHECK | New → Replied → Messaged → Contacted → Imported / Discarded（状态机） |
| quality CHECK | pending_review / verified / invalid / duplicate（入库闸门标签） |
| dedup_key | UNIQUE 去重键 |
| imported_lead_id | 转线索后回写的 leads.id 指针 |
| execution_log(JSON) | 执行轨迹 |
| first_seen_at / last_seen_at | 首次/最近观测 |

## FollowUpStrategy — 跟进策略（v17.6，JSON 存 TEXT）

WorkBuddy 采集分析线索时**一并提交**的结构化剧本，点击线索详情即可查看。intentLevel（high/medium/low）与 grade（A/B/C）正交，不可混用；nextAt 仅为建议展示，真正排期走 `zhike_add_followup`。

```json
{
  "version": 1,
  "intentLevel": "high",
  "intentScore": 82,
  "rationale": "评论明确下月交房并追问整装报价",
  "channels": ["私信", "电话"],
  "entryHook": "交房季整装清单",
  "steps": [
    { "at": "当天", "channel": "评论", "action": "评论区破冰", "script": "用交房季清单引导私信", "goal": "引导私信",
      "status": "done", "doneAt": "2026-12-07T11:00:00.000Z", "result": "已回复，客户已私信", "operator": "workbuddy" },
    { "at": "+2天", "channel": "私信", "action": "发同小区案例", "script": "发案例+报价区间", "goal": "问户型预算" },
    { "at": "+5天", "channel": "电话", "action": "约量尺", "script": "约免费量尺", "goal": "到店" }
  ],
  "nextAction": "私信发案例",
  "nextAt": "2026-12-09",
  "generatedAt": "2026-12-07T10:30:00.000Z",
  "generatedBy": "workbuddy"
}
```

- `steps[].at`：相对时点短串（当天/+2天/+5天/+1周），前端原样展示；`channel` 建议用 评论/私信/电话/到店。
- 生成纪律：话术要具体可发（含钩子/案例/目标），不写空话；步骤 2-4 步为宜。
- 解析容错：空串 / 非法 JSON / 结构不符一律视为无策略，不阻塞线索读取。

**v17.7 步骤执行字段**（`steps[]` 内，全可选、向后兼容；生成策略时不要预填，由执行时回填）：

| 字段 | 语义 |
|---|---|
| `status` | `pending`（默认，缺省即此态）/ `done`（已完成）/ `skipped`（已跳过） |
| `doneAt` | 完成/跳过时间 ISO；`status=pending` 时不存在 |
| `result` | 执行结果 / 实际话术 / 客户反馈，自由文本 |
| `operator` | `workbuddy`（MCP `zhike_update_strategy_step` 回填）/ `user`（前端详情卡勾选） |

执行态与独立排期时间线（`zhike_add_followup` / `lead_followups`）刻意解耦：策略步骤完成 ≠ 自动生成跟进记录。回填用 `zhike_update_strategy_step`（见 tools.md）。

## 已删除表（v20 · 2026-12-07）

> `b2b_companies` 及 `b2b_*` 流水线表（icp/sources/sites/meta/browse_sessions/cruise_checkpoints/browse_logs/page_digests）、`collector_accounts`（采集账号）、`comment_capture`、`workflow_runs/steps` 已在 v20 主流程清理中整体 DROP，**不再存在**。B2B 线索并入 `comment_leads` / `leads` 常规链路。任何工具/脚本/文档不得再引用这些表。
>
> **当前库结构的唯一事实源**：项目 `docs/schema.sql`（从真实库 `sqlite_master` 导出，`user_version=20`，23 表 / 36 索引）。本文件只讲 MCP 直接读写的字段语义，完整 DDL 一律以 schema.sql 为准。

## lead_followups — 跟进记录（zhike_add_followup 写入）

`id` / `lead_id` / `note` / `next_at`（非空即到期提醒）/ `done` / `created_at` / `done_at`

## 其他仍活跃的表（本 skill 不直接读写）

`lead_dupes` / `merge_log`（去重合并）、`comment_evidence`（截图证据）、`rpa_audit_log`（采集溯源审计）、`rpa_schedules`（调度）、`audit_log`（统一审计，append-only）、`b2b_meta`（元信息水位表，名字带 b2b 前缀但活跃——水位/备份/迁移哨兵）。

采集链路相关：`capture_rules`（规则 JSON）、`capture_tasks` / `task_items`（任务与条目）、`capture_content` / `capture_run`、`dataset`（去重记录）、`bridge_state`（浏览器桥状态）。

旧业务表（v20 保留但本 skill 不使用）：`tickets`（服务工单）、`contracts`（LTC 合同）。

> 完整 23 表 DDL 与索引见项目 `docs/schema.sql`。本 skill 编排只走 MCP 工具，不直接碰上述表——列在这是为了溯源与核对，不是调用授权。

## 并发与写入注意

- 应用与 MCP 可并发打开同一库（WAL + busy_timeout 5s），无需停应用。
- 写入遵循表 CHECK 约束，非法枚举由 MCP 层先行拦截并返回中文错误。
- 审计由应用写路径负责；MCP 直写 leads 不产生 audit_log 记录，跟进信息以 follow_up_history 追溯。

---

## v17.8 飞轮四表（migration v18）

### source_snapshots — 采集快照（明确数据来源）
`id` / `campaign_id` / `platform` / `source_url`（必填）/ `source_title` / `source_type`（social/search_discovery/b2b/other）/ `task_id` / `dataset_id` / `rule_id` / `content_sample`（≤600 字样本）/ `content_count` / `snapshot_json` / `captured_at` / `created_at`。
索引：`(campaign_id)`、`(task_id)`。与 dataset 是 1:N，快照是采集现场证据，不是去重记录。

### conversion_assessments — 转化判断依据
`id` / `campaign_id` / `lead_id` 或 `comment_lead_id` / `verdict`（convert/hold/discard）/ `score` / `criteria_version` / `signals`(JSON) / `evidence`(JSON) / `excluded_reasons`(JSON) / `note` / `created_at`。

### action_tasks — 用户行动任务
`id` / `campaign_id` / `lead_id` / `comment_lead_id` / `strategy_step_index` / `title` / `instruction` / `channel` / `status`（pending→in_progress→done|skipped）/ `priority` / `source_snapshot_id` / `created_by` / `assigned_to` / `due_at` / `created_at` / `updated_at` / `completed_at` / `result`（done 必填）/ `feedback`。
不复用 `tickets`（那是服务履约语义）。前端执行台面板与 MCP 同表同源。

### flywheel_experience — 飞轮经验
`id` / `campaign_id` / `round` / `category`（source/judgment/script/task/timing）/ `platform` / `pattern` / `lesson` / `verdict` / `confidence`(0~1) / `evidence_refs`(JSON) / `applied_count` / `created_at`。
索引：`(category, confidence)`。经验可变、可复利，不写不可变的 audit_log。
