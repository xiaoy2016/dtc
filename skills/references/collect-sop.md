# 采集 SOP 详版与平台 pack（WorkBuddy 权威源）

> 唯一权威采集操作手册。2026-12-07 由项目内 `.trae/skills/zhike-collect/`（已废弃）合并而来，消除双份文档分裂。
> 主 SOP 见 [SKILL.md §3A](../SKILL.md)；本文件是详版：十步拆解、异常分支、平台 pack。工具数口径：stdio 43 / HTTP 50。
> 纪律：采集只读（扩展只提取 DOM，不填表/不点提交/不注入路由改写）；**采集产物不自动转线索**，分析转线索走 SKILL.md §3。

## 1. 通道路由（意图 → 通道）

| 意图特征 | 通道 | 说明 |
| --- | --- | --- |
| 公开列表页（公告/黄页/电商列表，URL 直接可访问） | A · 扩展 + 通用规则 | 走下方十步 |
| YouTube 内容（视频页评论流/搜索页） | A + YouTube pack | 先查 pack（§3），无关键词搜索能力，需先拿视频 URL 列表 |
| 强风控社媒（抖音/小红书，需登录态） | A + 用户人工登录 | 请用户在本地浏览器登录后采；**不绕验证**（v17.4 红线） |

唯一采集通道 = 用户本地 Chrome + MV3 扩展（无 API 通道）。已沉淀 pack 的平台先复用规则模板，只改 startUrls/关键词；新平台采通后沉淀新 pack。

## 2. 采集十步（通道 A 详版）

链路：Agent →（十步）→ DTC MCP（127.0.0.1:5177）→ WS 桥 8765 → 本地 Chrome 扩展 → 目标页 DOM。每步不跳、不临场发挥；标签/页面状态会变，每次从①开始。工具调用优先已注册 MCP 工具，调试兜底 `scripts/mcp-call.mjs <tool> '<json>'`。

1. **探桥**：`zhike_ext_status` → 确认 `listening:true` 且 `connected:true`。
   - listening=false → 客户端未运行：`bash skills/scripts/zhike-app.sh status`，未启动则 `start`，等 25s 重探。
   - connected=false → 扩展未连：`zhike_ext_token` 取令牌 → 请用户打开扩展弹窗粘贴 token 连接 → 重探。
   - 注：`zhike_ext_open` 仅 HTTP 通道有（stdio 无）。
2. **列标签/开页**：`zhike_ext_tabs` 拿 http(s) 标签；目标页不在列表则 `zhike_ext_open {url}` 前台打开（等 complete+缓冲，规避后台标签节流）。
3. **快照校准**：`zhike_ext_snapshot {tabId, settleMs}` → `{title,url,anchorsSample,topSelectors}`。
   - settleMs：普通页 4000；重水合页（YouTube/抖音）≥6000，评论流建议 8000（clamp 4000~15000）。
   - 用 topSelectors + anchorsSample 推导 itemSelector 与字段选择器。
4. **编写规则 JSON**：`{name, startUrls, itemSelector, fields:[{name,selector,attr?}], pagination:{type,selector?}, limits:{maxItems,maxClicks,settleMs?}}`
   - 字段名语义化英文（author/content/likes/title/price）。
   - 列表翻页 type=next + selector；无限滚动 type=scroll（省略 selector）+ maxClicks≤5 起步。
5. **保存规则**：`zhike_rule_set {rule}` → `{id, version}`（同 id 重复保存 version+1 留痕，预期行为）。
6. **执行任务**：`zhike_ext_task_run {ruleId}` → 立即返回 `{taskId}` 后台执行。
7. **轮询进度**：`zhike_task_status {taskId}` → status + total/done/failed；间隔 3~5s，Running 期间不并发开任务。
8. **校验数据**：`zhike_dataset_list {taskId, limit}` 逐条抽查字段空/错位。
9. **导出**：`zhike_dataset_export {taskId}` → CSV 路径（exports/ 目录）。
10. **交付汇报 + 溯源**：报「规则版本/采集条数/去重后条数/失败数/CSV 路径」，抽 2~3 条样例；`zhike_trace {taskId}` 验证链可回看。**采集到此为止**，分析转线索走 SKILL.md §3。

## 3. 平台 pack

**v17.4 选型红线**：pack 只提供「公开可见内容」的采集规则；命中验证码 / 登录墙 / 安全验证一律停，换公开源或请用户人工过验证。禁止绕过、禁止自动化破解、禁止借用账号池规避风控。

### 3.1 YouTube · 视频页评论流（真机验证 2026-12-06，40 条评论一次采通）

- **无关键词搜索能力**：按关键词采需先用 YouTube 搜索页拿视频 URL 列表，再逐视频套本 pack。
- **反爬红线**：短时间连续多轮搜索页访问会撞 Google `sorry` 验证墙——每轮搜索间隔 ≥ 数分钟，同一意图最多 1~2 轮；撞墙即停，换已拿到 URL 的视频继续。
- 入口 URL：`https://www.youtube.com/watch?v=<videoId>`
- 规则模板（可直接 `zhike_rule_set`）：

```json
{
  "name": "YouTube 视频评论",
  "startUrls": ["https://www.youtube.com/watch?v=<videoId>"],
  "itemSelector": "ytd-comment-thread-renderer, ytd-comment-view-model",
  "fields": [
    { "name": "author", "selector": "#author-text" },
    { "name": "content", "selector": "#content-text" },
    { "name": "likes", "selector": "#vote-count-middle" }
  ],
  "pagination": { "type": "scroll" },
  "limits": { "maxItems": 500, "maxClicks": 10, "settleMs": 15000 }
}
```

- 字段模型：author=评论者 handle（意向联系人）、content=评论全文（意向分级输入）、likes=点赞数（热度参考）。
- 坑位注记：① 评论区懒加载，settleMs 必须 15000；② 必须前台开页（后台标签节流会撞 30s 超时）；③ complete≠稳定（扩展内建 1.2s 缓冲+1.5s 重注入自愈）；④ 双选择器父子重复匹配靠 dedup_key 自动去重；⑤ scroll 每轮 0.9 屏，maxScrolls=10 只覆盖首屏；⑥ YouTube 改版高频，0 条时回第 3 步快照看评论容器类名（view-model 是 2024+ 结构）。

### 3.2 采购招标站（ccgp 等）——已排除

> 用户硬约束（v17.8 起）：找客户只走社媒/搜索留言，**不走采购招标网站**。原 `pack-ccgp-notice` 已作废，不可复用。见 [sources.md](sources.md)。

## 4. 异常分支表

| 现象 | 处置 |
| --- | --- |
| connected=false | 第①步 token 流程；扩展弹窗保存 token 后自动连接 |
| snapshot 报 chrome:// URL | 第②步重拿 tabId，显式传 `{tabId}` |
| extract_page 报 Frame removed/not found | 扩展已内建缓冲+重试自愈；仍报错请用户重载扩展 |
| extract_page 超时（30s） | 必须前台开页；仍超时请用户重载扩展（后台标签节流） |
| 目标站验证码/安全验证 | **合规红线：不绕验证**。换公开源或请用户人工过验证 |
| task Done 但 dataset 0 条 | ① 扩展重载过没（chrome://extensions 刷新）② settleMs 加大到 10000+ ③ 回第③步重校准 ④ SPA 页先人工交互一次 |
| records 字段空但条目数对 | fields[].selector 相对条目根写错（多了 itemSelector 前缀或类名过期）→ 回第③步 |
| 部分条目 failed | `zhike_task_status` 看错误 → 修复后 `zhike_task_retry {taskId}` 断点续采 |
| 需要中止 | `zhike_task_pause {taskId}`（下一轮循环前停，pending 留给续采） |
| 去重为 0 新增 | dataset 按 dedup_key 哈希去重，重复采集同内容预期幂等，不算失败 |
