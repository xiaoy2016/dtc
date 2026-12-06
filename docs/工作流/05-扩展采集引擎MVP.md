# 05 · 扩展采集引擎 MVP（用户决策定案 2026-12-06）

## 一、决策依据（用户原话约束）

1. **DTC 核心 = 数据采集引擎**，不是先做 CRM；先做能采任何网页的通用工具，平台专用插件只是效率优化。
2. **只走用户本地 Chrome**：Chrome Extension MV3 连接用户现有浏览器（保留登录态/真实指纹）。「Playwright 兜底删掉，只要本地浏览器就行，做减法」。
3. **无 Python**：Electron + TypeScript 全栈（ws + better-sqlite3 + MCP TS SDK）。
4. **脚本版本化 + RPA 记录保留**：workbuddy 通过 DTC 控制浏览器形成工作流记录（RPA 记录），要有脚本版本，持续优化迭代；「采集工作流调度的规划要有方案才能调度」。
5. **MVP 五步顺序**：连接 Chrome → 当前网页采集 → 批量网页采集 → 规则系统（JSON + AI 生成先行）→ 任务管理（启动/暂停/继续/停止/重试/导出）。可视化点选编辑器放二期。
6. **执行纪律**：形成完整规划后执行到底不中断；全局代码过审，每个文件都要过；没用的删掉，看不懂的删掉；最小 MVP。

## 二、目标架构（减法后）

```
WorkBuddy（AI 分析/任务规划）
   │ MCP / HTTP（127.0.0.1:5177，现有）
DTC Electron 主进程
   ├─ mcp-http（49→重整后工具面）
   ├─ collect 采集引擎（新：规则/任务/记录/去重）
   ├─ comment-rpa 数据链（保留：capture_run/comment_capture/rule-engine/复核→线索/CSV/审计）
   ├─ youtube-api（保留：官方 API 采集通道）
   └─ browser-bridge（新：ws + token 鉴权，127.0.0.1:8765）
Chrome Extension MV3（用户本地 Chrome）
   ├─ background service worker（WS 客户端 + 指令路由）
   └─ content script（页面采集执行器）
```

## 三、删除清单（做减法）

| 删除 | 原因 |
| --- | --- |
| engine-host.ts（Playwright 引擎 + 随包 Chromium 探测） | 唯一通道改为扩展 |
| session-bridge.ts（cookie→Playwright storageState） | 无独立浏览器会话概念 |
| packages/comment-rpa/src/runner.ts + rhythm.ts + parse-script.ts + orchestrator.ts + queue.ts + script-contract.ts | 全部是 Playwright 执行语义 |
| scripts/public-douyin/kuaishou/rednote/youtube.ts（RPA 平台脚本） | 由通用采集规则 JSON 取代 |
| 随包 Chromium 目录 client/build/resources/browsers/ | 不再使用 |
| 账号浏览器域（collector_accounts 服务/IPC/MCP 工具/渲染层页） | 登录态在用户 Chrome，账号域无意义（表保留历史） |
| OCR + 截图域（依赖 RPA page 句柄） | 依赖已删通道 |
| 相关浏览器测试（runner.test 等） | 被新通道测试取代 |

保留：dedupe.ts / rule-engine.ts / audit-model.ts / db.ts（数据链）、youtube-api.ts、scheduler（触发对象改造）、复核→线索→CSV 全链。

## 四、新增清单（最小 MVP）

1. **browser-bridge**（client/services/bridge/browser-bridge.ts）：WebSocketServer(ws) 127.0.0.1:8765；首条消息 token 鉴权（timingSafeEqual，token 生成后存 ops.db）；`browserCommand(action, params, timeout)` 请求/响应（request_id + pending map）。动作面最小集：`get_tabs` / `extract_page`（按规则 JSON 提取）/ `open_url` / `close_tab` / `ping`。
2. **chrome-extension/**（MV3，开发者模式加载）：manifest.json（host_permissions: `<all_urls>` + tabs/storage/scripting）+ background.js（WS 重连 + auth + chrome.scripting.executeScript 动态注入提取——过审注记：实现口径为动态注入，无预注册 content.ts）+ popup（显示连接状态与 token 输入）。
3. **采集规则 JSON 契约**（packages/collect/src/rule-contract.ts）：
   `{ id, name, version, updatedAt, startUrls?, itemSelector?, fields:[{name, selector, attr?}], pagination?: {type:'next'|'load-more'|'scroll', selector?}, limits:{maxItems,maxScrolls} }`
   存 ops.db 表 `capture_rules`（版本化：每次保存新 version 递增，审计留痕）。
4. **任务引擎**（client/services/collect/）：表 `capture_tasks`（id/ruleId/urls JSON/status/progress/created）+ `dataset`（id/taskId/url/record JSON/dedup_key/content_hash/captured_at）。逐 URL 执行：open_url → extract_page → 标准化 → dedup_key 去重入库 → 断点标记（每 URL 一行进度）→ 失败重试计数。与 capture_run 语义同构（批次/审计沿用 rpa_audit_log）。
5. **MCP 工具面**（重整）：删 zhike_rpa_start/stop/status/comments/runs/scripts/engine/accounts_*/screenshot/ocr_*；新增 `zhike_ext_status`（bridge 连接态）`zhike_ext_token` `zhike_ext_snapshot`（当前页结构摘要，供 AI 生成规则）`zhike_rule_set` `zhike_rule_list` `zhike_ext_task_run` `zhike_task_status` `zhike_task_list` `zhike_dataset_list` `zhike_dataset_export`。YouTube API 工具与线索/分析/导出工具全保留。
6. **调度改造**：scheduler rpa-capture 触发 → collect task run（定时批量采集）。
7. **渲染层**：删 RPA 工作台/账号管理/OCR 死页；采集任务页连新 IPC（rpa:stop 等改名 collect:*）。

## 五、执行顺序与门禁

P0 计划 → A1 删 Playwright → A2 删账号/OCR/渲染层死页 → B1 bridge+扩展 → B2 引擎+表 → B3 工具面+调度 → C1 新测试+三门禁 → C2 全局逐文件过审+台账。

三门禁：`npm run typecheck` / `npm test`（vitest 重整后口径）/ `node packages/mcp-server/mcp-fulltest.mjs`（49 用例同步重整）。台账：31-审计台账 + 21-断点。不主动 commit（等用户确认）。

## 六、安全边界

- bridge 仅绑 127.0.0.1 + token 鉴权（timingSafeEqual）；扩展与 DTC 同机信任模型。
- 采集只读 DOM（不提交表单、不绕人机验证）；用户登录态仅被读取展示数据。
- dataset 仅存公开可见字段；导出走现有导出目录。
