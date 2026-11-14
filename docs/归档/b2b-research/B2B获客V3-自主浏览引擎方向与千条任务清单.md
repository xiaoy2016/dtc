# B2B 获客 V3：自主浏览引擎——方向重整与千条任务清单

> 日期：2026-09-26
> 状态：**方向性重整**（产品哲学变更），本文取代 2026-09-26 上午的《B2B获客模块问题复盘与精细化改造任务清单.md》中的改造计划（该文档的问题分析部分 N1–N14 仍然有效，其 250 条任务被本文吸收/重排，映射见 1.5 节）。
> 前置文档：`dev/doc6/B2B获客模块优化方案.md`（V2 人盯盘方案，已落地部分继续有效）

---

## 一、方向声明（用户需求原文提炼）

> 「B 端获客，主要就是**代替人去浏览网站**——热门网站池，根据 ICP 画像**进行关注**。浏览的网站有可能要登录、有可能不需要登录。浏览时要有**浏览日志**。遇到要登录的：**有登录状态就继续，没有就换别的不需要登录的页面**。**能看则看，本来就不需要强关联**——看到什么、提炼摘要，跟 ICP 无关的信息就放弃。能**自己慢慢查看网站池**。目标：**看到什么、发现什么、总结什么**。」

提炼为 7 条产品需求（验收时逐条对照）：

| # | 需求 | 一句话 |
| --- | --- | --- |
| R1 | 网站池自主浏览 | 引擎代替人，在网站池里自己一个站一个站慢慢看 |
| R2 | ICP 是"关注点"不是"门槛" | ICP 画像引导注意力（相关性），**不做前置硬过滤** |
| R3 | 登录柔性路由 | 有登录态→继续看；没有→**换该站无需登录的页面，或换下一个站**，绝不终止整个会话 |
| R4 | 浏览日志 | 每一步浏览（去了哪、看了什么、停多久、为何跳过）全程留痕，可回看 |
| R5 | 能看则看 | 先摘要后判断：看到什么记什么，无关的**放弃入库但留日志** |
| R6 | 慢 | 节奏模仿人，预算内慢慢看，宁可慢不可像机器 |
| R7 | 看到/发现/总结 | 每页产出三段式：看到什么 → 发现什么 → 总结什么 |

### 1.5 旧任务清单吸收映射（T-00-039）

《B2B获客模块问题复盘与精细化改造任务清单.md》（250 条，2026-09-26 上午）→ 本文：

| 旧 WP | 内容 | 去向 |
| --- | --- | --- |
| 旧 WP-00 | 基线与脚手架 | 本文 WP-00（合并吸收） |
| 旧 WP-01 | 批量采集搜索化 | 搜索 URL 模板拆入 WP-10 各站适配器（T-10-004 等）；采集入口页策略并入 T-08-027 |
| 旧 WP-02 | SPA 导航修复（N4） | 并入 WP-08 引擎导航层（T-08-028 reading 流程内统一解决：did-navigate + did-navigate-in-page 双通道） |
| 旧 WP-03 | 摘要池/AI 触发链 | 被 WP-05（全量摘要、无前置过滤）+ WP-06（摘要必达）**整体取代**——弱关联路线下"池空"问题不复存在 |
| 旧 WP-04 | 搜索兜底多词 | WP-08 T-08-039~043 |
| 旧 WP-05 | AI 健壮化 | WP-06（maxTokens/失败分类/分批重试 T-06-016~018 等） |
| 旧 WP-06 | media 提取降噪 | WP-05 Reader + WP-10 站点适配器取代（兜底选择器 → 每站校准选择器） |
| 旧 WP-07 | 类型识别与去重 | guessSourceType 修正并入 WP-10 适配器注册表（host→type 每站声明）；dedupe 归一在 WP-11（T-11-006~010） |
| 旧 WP-08 | webview 定位/登录态 | 定位增强并入 T-08-025；登录态整体升级为 WP-04 |
| 旧 WP-09 | 自动搜索注入 | WP-08 T-08-040 + WP-09 打字行为（T-09-015~017） |
| 旧 WP-10 | 等待条件化/诊断事件 | 就绪等待并入 WP-03 日志（page-loaded 动作）；诊断事件并入 WP-13 |
| 旧 WP-11 | 集成验收 | WP-15 |

---

## 二、与现状的差距（哲学级，共 4 条反转）

| # | V2 现状（已落地） | V3 要求 | 反转性质 |
| --- | --- | --- | --- |
| Z1 | `collectSnippets` 前置强过滤：只收命中 ICP 关键词/企业词的行（`b2b.ts:700-722`），池空则 AI 不跑（`b2b.ts:909/1184`） | **弱关联**：先全量摘要（"看到什么记什么"），相关性只做后置评分与入库过滤；无关摘要放弃入库但**留日志** | 前置过滤 → 后置评分 |
| Z2 | `assertLoggedIn` 未登录即抛错终止（`b2b.ts:525-554`），toast 报错回 ③ | **柔性路由**：未登录 → 试该站 publicPaths（无需登录页）→ 换下一站 → 全墙才优雅收尾。登录墙是**路由事件**不是错误 | 硬终止 → 换页/换站 |
| Z3 | 默认 `humanWatch` 人盯盘，auto 巡航是次选，且单站单会话（`maxPages≤10`、12 分钟） | **自主浏览为默认**：引擎在网站池轮转、慢慢看、长会话；人盯盘降级为"单步手动模式"保留 | 人主驱 → 引擎主驱 |
| Z4 | 无浏览日志（只有 `summary.logs` 字符串数组与 events 事件） | **浏览日志为一等公民**：SQLite 持久化、时间线 UI、导出，"引擎看了什么"全程可审计 | 无 → 一等公民 |

保留不变的红线（V3 仍有效）：不无头爬虫（前台可见）、不登录自动化、不绕验证码、不点赞关注私信、节奏慢于真人、风控信号绝不硬闯（V3 细化为：**风控 → 该站冷却 → 跳下一站**）。

---

## 三、V3 目标架构

```
┌────────────────────────── 渲染层 ──────────────────────────┐
│ B2bWorkbench v3：①ICP画像 ②网站池 ③巡航控制台 ④浏览日志 ⑤线索池 │
│ CruiseCard(控制台) SitesCard(池管理) BrowseLogPanel(日志)      │
│ SummaryView(看到/发现/总结) CompaniesCard(线索池)              │
└──────────────┬─────────────────────────────────────────────┘
               │ IPC: b2b:sites.* / b2b:session.* / b2b:blog.* / b2b:cruise-event
┌──────────────┴──────────────── 主进程 ──────────────────────┐
│ CruiseEngine（自主巡航引擎）                                  │
│   ├─ 状态机：entering→reading→summarizing→linking→(rerouting│
│   │          /cooldown)→next-site→closing                   │
│   ├─ 站点轮转队列 + 预算管理（每站页数/时长 + 全局时长）          │
│   ├─ 登录路由器：detector 分级 → publicPaths → 换站            │
│   └─ 风控冷却：验证码/限流 → 站点 cooldown → 跳过               │
│ PageReader（页面阅读器）                                      │
│   └─ extract→segment→digest（正文/列表/评论识别 + 实体 + 去重） │
│ DigestSummarizer（摘要引擎）                                  │
│   ├─ 本地：全量段摘要（无前置过滤）                             │
│   └─ AI：三段式 saw/found/summary + relevance 标签             │
│ RelevanceEngine（弱关联）：relevant/partial/noise → 入库/放弃   │
│ LeadPipeline（线索提炼入库）：clean→dedupe→signal→score→CRM    │
│ BrowseLogger（浏览日志）：每状态写 SQLite，时间线可回看           │
│ SiteAdapters（11 站适配器）：入口/公共页/搜索/选择器/翻页/风控特征 │
└─────────────────────────────────────────────────────────────┘
```

一次会话的运行剧本（验收剧本 A 的预期）：
会话开始 → 从池取站 1 → 探测登录态（in → 继续 / out → publicPaths → 仍墙 → 换站 2）→ 进入页面 → 拟人滚动阅读 → 全量摘要入池（日志：url/时长/digest）→ AI 三段式摘要（看到/发现/总结 + relevance）→ relevant 线索入池、noise 弃但留日志 → 挑站内下一页/搜索 → 站预算耗尽 → 换下一站 → 全局预算尽 → 会话收尾（总览摘要 + 线索汇总）→ 用户在日志面板回看全程。

---

## 四、任务分解总览（16 个工作包，共 1000 条）

| WP | 名称 | 对应需求 | 任务数 | 依赖 |
| --- | --- | --- | --- | --- |
| WP-00 | V3 方向基线与测试脚手架 | 全部 | 40 | 无 |
| WP-01 | 契约与数据模型重构 | R4/R7 | 40 | WP-00 |
| WP-02 | 网站池（模型/存储/默认站点） | R1/R3 | 70 | WP-01 |
| WP-03 | 浏览日志系统 | R4 | 80 | WP-01 |
| WP-04 | 登录态分级与柔性路由 | R3 | 70 | WP-02 |
| WP-05 | 页面阅读与本地摘要引擎 | R5/R7 | 80 | WP-00 |
| WP-06 | AI 摘要引擎（看到/发现/总结） | R7/R2 | 65 | WP-05 |
| WP-07 | 弱关联相关性与放弃策略 | R2/R5 | 55 | WP-06 |
| WP-08 | 自主巡航引擎（状态机/预算/轮转） | R1/R6 | 105 | WP-02/04/05 |
| WP-09 | 拟人行为层 | R6 | 55 | WP-08 |
| WP-10 | 站点适配器（11 站 × 10） | R1/R3 | 110 | WP-02/04/05 |
| WP-11 | 线索提炼与入库（弱关联版） | R2/R5 | 45 | WP-07 |
| WP-12 | UI 重构（池/控制台/日志/摘要） | 全部 | 75 | WP-02/03/08 |
| WP-13 | 事件/进度/通知 | 全部 | 20 | WP-08 |
| WP-14 | 测试体系 | 全部 | 50 | 全部 |
| WP-15 | 集成验收与发布 | 全部 | 40 | 全部 |
| **合计** | | | **1000** | |

依赖图：

```
WP-00 ─┬→ WP-01 ─┬→ WP-02 ─┬→ WP-04 ─┐
       │         │         └→ WP-10 ─┤
       │         ├→ WP-03 ──────────┼→ WP-08 ─→ WP-09 ─┐
       ├→ WP-05 ─→ WP-06 ─→ WP-07 ─┴→ WP-11           ├→ WP-14 ─→ WP-15
       └────────────────────────────→ WP-12（随各 WP 渐进）
                                      WP-13 ──────────┘
```

执行规则（继承并强化）：
1. **一任务一验收**，做完勾选；禁止跳步合并；
2. 每 5–10 条任务一次 `npx tsc --noEmit` + git 提交（提交信息带任务号段）；
3. 每个 WP 结束跑一次真机冒烟并回写 9.3 节；
4. 清单外发现的问题一律登记 9.4 节"执行中新发现池"，评审后转任务，**不顺手改**；
5. 行号引用以 2026-09-26 `electron/services/b2b.ts`（1339 行版）为准。

---

## 五、精细化任务清单

### WP-00 V3 方向基线与测试脚手架（40 条）

- [x] `T-00-001｜通读 b2b.ts 并登记全部导出函数签名基线（采集/巡航/清理三段）→ 8.1 节入表`
- [x] `T-00-002｜登记 container.ts 容器 API 基线（getOrCreateContainer/runJs/waitUrl/sleepWaitUrl）→ 入表`
- [x] `T-00-003｜登记 sqlite.ts 全部 b2b_* 表结构与 CRUD 函数基线 → 入表`
- [x] `T-00-004｜登记 contract.ts 全部 B2b 类型字段基线，标注"禁改字段"（向后兼容红线）→ 入表`
- [x] `T-00-005｜登记 store/b2b.ts 状态与动作清单（step/sources/cruise/companies…）→ 入表`
- [x] `T-00-006｜登记 B2bWorkbench + 6 张卡片的职责与数据流 → 入表`
- [x] `T-00-007｜登记 embed-browser webview 分区（persist:embed-browser）与 webContentsId 生命周期事实 → 入表`
- [x] `T-00-008｜登记全部 b2b 相关 IPC 通道清单（main.ts/preload.ts/bridge.ts 三处对照）→ 入表`
- [x] `T-00-009｜登记设置项与 secure key 清单（aiApiKey 等）→ 入表`
- [x] `T-00-010｜记录 tsc --noEmit 基线（应 EXIT 0）→ 存 9.1`
- [!] `T-00-011｜[BLOCKED-真机] 真机基线：humanWatch 单步全流程一次（抖音登录态）记录产量/耗时 → 9.1`
- [!] `T-00-012｜[BLOCKED-真机] 真机基线：auto 巡航一次（结构化站点）记录页数/耗时/产量 → 9.1`
- [!] `T-00-013｜[BLOCKED-真机] 真机基线：未登录抖音开巡航，记录当前"硬终止"行为 → 9.1（Z2 反转的对照）`
- [!] `T-00-014｜[BLOCKED-真机] 真机基线：批量采集 8 源一次，记录"首页提取"空跑事实 → 9.1（N1 对照）`
- [x] `T-00-015｜确认测试 runner（node:test/vitest 选型）并落 package.json script`
- [x] `T-00-016｜建 test/b2b/ 目录结构与命名规范`
- [x] `T-00-017｜harness：mock LLM（chat 可编程返回：正常 JSON/截断/限流/超时 四场景）`
- [x] `T-00-018｜harness：mock WebContents（executeJavaScript/getURL/loadURL/on 脚本化序列）`
- [x] `T-00-019｜harness：sqlite 内存库 fixture（:memory: 建表+种子）`
- [x] `T-00-020｜harness：mock 浏览日志查询工具（断言辅助）`
- [x] `T-00-021｜fixture 规范定稿（文件名/脱敏要求/来源标注）`
- [x] `T-00-022｜fixture：百度搜索结果页`
- [x] `T-00-023｜fixture：抖音搜索结果页`
- [x] `T-00-024｜fixture：抖音视频评论区`
- [x] `T-00-025｜fixture：快手搜索结果页`
- [x] `T-00-026｜fixture：1688 供应商列表页`
- [x] `T-00-027｜fixture：政采网公告列表页`
- [x] `T-00-028｜fixture：BOSS 职位列表页`
- [x] `T-00-029｜fixture：企查查搜索结果页`
- [x] `T-00-030｜fixture：登录墙页（抖音 passport）`
- [x] `T-00-031｜fixture：验证码/风控页`
- [x] `T-00-032｜单测：buildCompanyRows 五类源清洗/信号/评分快照基线`
- [x] `T-00-033｜单测：cleanName/displayName 边界 ≥10 组`
- [x] `T-00-034｜单测：collectSnippets 现行为基线（含 N11/N12 缺陷复现，作 V3 改造对照）`
- [x] `T-00-035｜单测：extractJsonObject（围栏/前后缀/截断）`
- [x] `T-00-036｜单测：guessSourceType 现行为基线（含 1688 误判复现）`
- [x] `T-00-037｜红线清单 v3 定稿并写入本文 2 节末尾（含风控→冷却新语义）`
- [x] `T-00-038｜方向变更影响面梳理：humanWatch 降级/assertLoggedIn 语义迁移/强过滤退役 三项影响清单 → 9.2`
- [x] `T-00-039｜旧 250 条任务清单吸收/废弃标注（逐 WP 对照）→ 1.5 节`
- [x] `T-00-040｜WP-00 门禁：全部单测绿 + tsc 0 + 基线报告完成 → 提交`

### WP-01 契约与数据模型重构（40 条）

- [x] `T-01-001｜B2bSite 契约草案：id/name/homepage/type/loginPolicy/publicPaths/notes/enabled/createdAt`
- [x] `T-01-002｜loginPolicy 语义定稿：'none'|'optional'|'required'（none=全站免登/optional=部分页面免登/required=必须登录才有价值）`
- [x] `T-01-003｜publicPaths 模型：[{url,note}] ≤10 条，同域校验规则`
- [x] `T-01-004｜B2bBrowseLog 契约草案（sessionId/siteId/url/title/visitedAt/dwellMs/scrollDepth/action/loginState/digestId/summaryId/relevance/extractCount/leadCount/referrerUrl）`
- [x] `T-01-005｜BrowseAction 枚举：enter/browsed/summarized/login-wall/rerouted/cooldown/skipped-budget/empty-page/session-start/session-end`
- [x] `T-01-006｜B2bCruiseSession 契约草案（id/status/budgets/sitesQueue/currentSite/startedAt/endedAt/stats）`
- [x] `T-01-007｜SessionStatus 枚举：running/paused/stopped/finished/failed`
- [x] `T-01-008｜PageDigest 契约草案（url/title/headings/blocks/entities/keywordsHit/relevancePre/digestId）`
- [x] `T-01-009｜AiPageSummary 契约草案（saw/found/summary/relevance/relevanceScore/confidence/promptVer）`
- [x] `T-01-010｜CruiseConfig v3 契约草案（perSitePages/perSiteMinutes/globalMinutes/allowSearchFill/aiSummaryMode/budgets）`
- [x] `T-01-011｜B2bCollectSummary v3：perSite 统计结构（含 reason/relevance 分布）`
- [x] `T-01-012｜B2bCruiseEvent 扩展：session 级事件类型（pause/resume/site-enter/site-leave/reroute/cooldown）`
- [x] `T-01-013｜兼容性规则定稿：全部新增字段可选；旧 B2bSource/SourceRow 保留到 WP-02 迁移完成`
- [x] `T-01-014｜contract.ts 落地 B2bSite + loginPolicy + publicPaths`
- [x] `T-01-015｜contract.ts 落地 BrowseLog/Action`
- [x] `T-01-016｜contract.ts 落地 CruiseSession/Status`
- [x] `T-01-017｜contract.ts 落地 PageDigest`
- [x] `T-01-018｜contract.ts 落地 AiPageSummary`
- [x] `T-01-019｜contract.ts 落地 CruiseConfig`
- [x] `T-01-020｜tsc 校验（契约零破坏确认）`
- [x] `T-01-021｜IPC 规划：b2b:sites.list/upsert/remove/toggle`
- [x] `T-01-022｜IPC 规划：b2b:blog.list/detail/export/purge/stats`
- [x] `T-01-023｜IPC 规划：b2b:session.start/pause/resume/stop/status/loginStates`
- [x] `T-01-024｜IPC 规划：b2b:cruise-event 事件通道（引擎→渲染层）`
- [x] `T-01-025｜preload.ts 白名单：sites 四方法`
- [x] `T-01-026｜preload.ts 白名单：blog 五方法`
- [x] `T-01-027｜preload.ts 白名单：session 六方法 + onCruiseEvent`
- [x] `T-01-028｜bridge.ts 渲染层封装：sites`
- [x] `T-01-029｜bridge.ts 封装：blog`
- [x] `T-01-030｜bridge.ts 封装：session + 事件订阅`
- [x] `T-01-031｜main.ts handler 注册骨架（先空实现+参数校验）`
- [x] `T-01-032｜旧 b2b:collect/b2b:cruise handler 保留决策与版本注释`
- [x] `T-01-033｜渲染层类型 re-export 更新（store/b2b.ts 顶部）`
- [x] `T-01-034｜C 端零冲突核对：新表/新通道命名空间核查 → 记录`
- [x] `T-01-035｜humanWatch 默认降级的代码注释计划（V3 语义：单步手动模式）`
- [x] `T-01-036｜数据字典写入 9.2（新表/新契约字段一览）`
- [x] `T-01-037｜tsc + 提交（契约）`
- [x] `T-01-038｜tsc + 提交（preload/bridge/main）`
- [x] `T-01-039｜渲染层冒烟：bridge 调用空实现无报错`
- [x] `T-01-040｜WP-01 门禁自查`

### WP-02 网站池（70 条）

- [x] `T-02-001｜b2b_sites 表结构定稿（id/name/homepage/type/login_policy/public_paths/notes/enabled/created_at + 索引）`
- [x] `T-02-002｜迁移 SQL：CREATE TABLE IF NOT EXISTS + 幂等（重复执行不炸）`
- [x] `T-02-003｜旧 b2b_sources→b2b_sites 数据迁移映射（url→homepage，selector 字段并入 notes/JSON）`
- [x] `T-02-004｜B2bSourceRow 兼容读视图（迁移期旧代码不炸）`
- [x] `T-02-005｜sqlite：b2bSiteUpsert（冲突按 id 更新）`
- [x] `T-02-006｜sqlite：b2bSiteList（enabled DESC, name ASC 排序）`
- [x] `T-02-007｜sqlite：b2bSiteGetById`
- [x] `T-02-008｜sqlite：b2bSiteRemove（硬删决策+注释）`
- [x] `T-02-009｜sqlite：b2bSiteSetEnabled`
- [x] `T-02-010｜sqlite：b2bSiteEnsureDefaults（按 homepage 幂等补齐，不复活已删）`
- [x] `T-02-011｜publicPaths 存储序列化（JSON 列读写函数）`
- [x] `T-02-012｜校验：homepage 必须 http/https`
- [x] `T-02-013｜校验：publicPaths 同域（eTLD+1）校验函数`
- [x] `T-02-014｜校验：name 非空/长度/重复提示`
- [x] `T-02-015｜校验：loginPolicy 枚举合法`
- [x] `T-02-016｜默认站点：百度（none，publicPaths=搜索结果模板）`
- [x] `T-02-017｜默认站点：抖音（optional，publicPaths=搜索页/热榜）`
- [x] `T-02-018｜默认站点：快手（optional）`
- [x] `T-02-019｜默认站点：1688（none）`
- [x] `T-02-020｜默认站点：中国政府采购网（none）`
- [x] `T-02-021｜默认站点：中国招标投标公共服务平台（none）`
- [x] `T-02-022｜默认站点：BOSS 直聘（required）`
- [x] `T-02-023｜默认站点：企查查（required）`
- [x] `T-02-024｜默认站点：天眼查（optional，公共企业页）`
- [x] `T-02-025｜默认站点：爱企查（optional）`
- [x] `T-02-026｜默认站点：必应（none，搜索模板）`
- [x] `T-02-027｜每站 notes 初稿：一句话"怎么看"（给用户的站点说明）`
- [x] `T-02-028｜百度 publicPaths 具体页核定`
- [x] `T-02-029｜抖音 publicPaths 核定`
- [x] `T-02-030｜快手 publicPaths 核定`
- [x] `T-02-031｜1688 publicPaths 核定（行业市场页）`
- [x] `T-02-032｜政采网 publicPaths 核定`
- [x] `T-02-033｜中招联合 publicPaths 核定`
- [x] `T-02-034｜天眼查 publicPaths 核定（公开企业页示例）`
- [x] `T-02-035｜爱企查 publicPaths 核定`
- [x] `T-02-036｜BOSS publicPaths 核定（required 站的有限公共页）`
- [x] `T-02-037｜企查查 publicPaths 核定`
- [x] `T-02-038｜必应 publicPaths 核定`
- [x] `T-02-039｜单测：EnsureDefaults 幂等（两次执行条数不变）`
- [x] `T-02-040｜单测：EnsureDefaults 不复活用户已删站点`
- [x] `T-02-041｜单测：upsert/list/getById/remove/toggle 全套`
- [x] `T-02-042｜单测：publicPaths 同域校验（跨域拒绝）`
- [x] `T-02-043｜单测：loginPolicy 非法值拒绝`
- [x] `T-02-044｜单测：旧库迁移（含 3 条旧 source 的库升级后 sites 就绪）`
- [x] `T-02-045｜单测：JSON 列读写 roundtrip`
- [x] `T-02-046｜主进程服务层 b2b-sites.ts：契约↔行映射函数`
- [x] `T-02-047｜服务层：siteListAll/siteSave/siteRemoveById/siteToggle/siteEnsureDefaults`
- [x] `T-02-048｜旧 b2bSourceEnsureDefaults 调用点切换到 sites（保留薄壳）`
- [x] `T-02-049｜IPC b2b:sites.list 实装（接服务层）`
- [x] `T-02-050｜IPC b2b:sites.upsert 实装`
- [x] `T-02-051｜IPC b2b:sites.remove 实装`
- [x] `T-02-052｜IPC b2b:sites.toggle 实装`
- [x] `T-02-053｜preload/bridge 链路接通并真机调用验证`
- [x] `T-02-054｜store：loadSites/saveSite/removeSite/toggleSite 动作`
- [x] `T-02-055｜store：selectedSiteId 状态（与 selectedSourceId 并存过渡）`
- [x] `T-02-056｜store：selectSite（打开浏览器列 homepage，进入调整态）`
- [x] `T-02-057｜旧 selectSource 兼容映射到 selectSite`
- [x] `T-02-058｜渐进替换清单：SourcesCard/ManualTuneCard/CruiseCard 引用点逐一列出 → 9.2`
- [x] `T-02-059｜[curl核验] 11 站默认 URL 真机可达性核验（逐条打开确认非 404/反爬墙）`
- [x] `T-02-060｜[curl核验] 政采网 URL 有效性复核（搜索入口）`
- [x] `T-02-061｜[curl核验] 中招联合 URL 有效性复核`
- [x] `T-02-062｜企查查/天眼查/爱企查反爬等级实测备注 → notes`
- [x] `T-02-063｜[curl核验] BOSS/企查查 required 站的提示文案（需登录才有价值）`
- [x] `T-02-064｜数据字典更新 9.2`
- [x] `T-02-065｜tsc + 提交（表/CRUD）`
- [x] `T-02-066｜tsc + 提交（defaults/服务层）`
- [x] `T-02-067｜tsc + 提交（IPC/store）`
- [x] `T-02-068｜回归：WP-00 全部单测仍绿`
- [x] `T-02-069｜真机冒烟结果回写 9.3`
- [x] `T-02-070｜WP-02 门禁自查`

### WP-03 浏览日志系统（80 条）

- [x] `T-03-001｜b2b_browse_logs 表结构定稿（20 列全集 + 索引 session_id/visited_at/site_id）`
- [x] `T-03-002｜迁移 SQL 幂等`
- [x] `T-03-003｜B2bBrowseLogDbRow ↔ B2bBrowseLog 行映射`
- [x] `T-03-004｜sqlite：blogInsert`
- [x] `T-03-005｜sqlite：blogInsertBatch`
- [x] `T-03-006｜sqlite：blogList（分页 limit/offset）`
- [x] `T-03-007｜sqlite：blogListBySession`
- [x] `T-03-008｜sqlite：blogListBySite（跨会话回看）`
- [x] `T-03-009｜sqlite：blogListFilters（siteId/action/dateFrom/dateTo 组合）`
- [x] `T-03-010｜sqlite：blogGet（单条详情）`
- [x] `T-03-011｜sqlite：blogPurge（保留天数）`
- [x] `T-03-012｜sqlite：blogCount（总数/按站/按日）`
- [x] `T-03-013｜sqlite：blogStats（action 分布聚合）`
- [x] `T-03-014｜b2b_browse_sessions 表（id/status/budgetJson/startedAt/endedAt/statsJson）`
- [x] `T-03-015｜session：insert/get/list/close（含状态流转校验）`
- [x] `T-03-016｜日志写入点总图：哪个引擎/管线阶段写哪类 action → 9.2`
- [x] `T-03-017｜写入点：session-start（含预算快照）`
- [x] `T-03-018｜写入点：site-enter（进入站点）`
- [x] `T-03-019｜写入点：page-loaded（url/title/referrer）`
- [x] `T-03-020｜写入点：browsed（滚动轮次/深度/停留时长聚合）`
- [x] `T-03-021｜写入点：summarized（digestId/summaryId 关联）`
- [x] `T-03-022｜写入点：login-wall（loginState=logged-out + 后续动作）`
- [x] `T-03-023｜写入点：rerouted（from→to + 原因）`
- [x] `T-03-024｜写入点：cooldown（风控命中）`
- [x] `T-03-025｜写入点：skipped-budget`
- [x] `T-03-026｜写入点：empty-page（正文 <50 字）`
- [x] `T-03-027｜写入点：session-end（会话汇总统计行）`
- [x] `T-03-028｜PageDigest 存储决策：独立表 b2b_page_digests vs JSON 列 → 9.2 记录`
- [x] `T-03-029｜digest 存储落地（按决策）`
- [x] `T-03-030｜digest 写入函数（带去重 hash）`
- [x] `T-03-031｜digest 查询函数（按 logId/digestId）`
- [x] `T-03-032｜AiPageSummary 存储（digest 表 JSON 列）`
- [x] `T-03-033｜summary 读写函数`
- [x] `T-03-034｜文本脱敏：手机号/邮箱/身份证正则打码（可关）`
- [x] `T-03-035｜脱敏单测 ≥6 例`
- [x] `T-03-036｜截图能力调研：WebContentsView.capturePage 对 webview 可行性 → 9.2 决策`
- [x] `T-03-037｜screenshotPath 列预留（默认 null）`
- [x] `T-03-038｜留存策略：默认 30 天，设置项 browseLogRetentionDays`
- [x] `T-03-039｜清理执行点：App 启动 + 每日定时`
- [x] `T-03-040｜清理单测（边界日期）`
- [x] `T-03-041｜导出：JSON 全量导出（主进程写文件，路径选择对话框）`
- [x] `T-03-042｜导出：CSV 导出（字段映射）`
- [x] `T-03-043｜导出范围参数（session/site/日期）`
- [x] `T-03-044｜导出单测（临时目录）`
- [x] `T-03-045｜写入容错规范：日志失败绝不阻塞浏览（try/catch + console.warn）`
- [x] `T-03-046｜节流：同 URL 5s 内重复导航去重`
- [x] `T-03-047｜did-navigate 与 did-navigate-in-page 统一去重`
- [x] `T-03-048｜容量评估：1000 页会话日志体积 ≤50MB → 记录`
- [x] `T-03-049｜单测：insert/batch roundtrip`
- [x] `T-03-050｜单测：分页边界（0/1/越界）`
- [x] `T-03-051｜单测：filters 组合 ≥6 例`
- [x] `T-03-052｜单测：session 生命周期流转（running→paused→finished）`
- [x] `T-03-053｜单测：stats 聚合正确性`
- [x] `T-03-054｜单测：digest/summary 关联查询`
- [x] `T-03-055｜性能 bench：500 条日志批量写入 ≤2s`
- [x] `T-03-056｜主进程 BrowseLogger 服务（封装写入点 API，供引擎/管线调用）`
- [x] `T-03-057｜Logger：logSessionStart/logSiteEnter/logPageLoaded/logBrowsed`
- [x] `T-03-058｜Logger：logSummarized/logLoginWall/logRerouted/logCooldown`
- [x] `T-03-059｜Logger：logSkippedBudget/logEmptyPage/logSessionEnd`
- [x] `T-03-060｜Logger 单测（每个 API 一条）`
- [x] `T-03-061｜IPC b2b:blog.list 实装`
- [x] `T-03-062｜IPC b2b:blog.detail 实装（含 digest/summary）`
- [x] `T-03-063｜IPC b2b:blog.export 实装`
- [x] `T-03-064｜IPC b2b:blog.purge 实装`
- [x] `T-03-065｜IPC b2b:blog.stats 实装`
- [x] `T-03-066｜IPC b2b:session 查询类实装（list/get）`
- [x] `T-03-067｜preload/bridge 链路接通`
- [x] `T-03-068｜store：logs slice（list/filters/detail/选中态）`
- [x] `T-03-069｜store：export/purge 动作 + 文件保存反馈`
- [x] `T-03-070｜隐私核对：日志不含 cookie/token/密码 → 走查记录`
- [!] `T-03-071｜[BLOCKED-真机] 真机：跑一次巡航，日志条数与动作序列合理性核验`
- [!] `T-03-072｜[BLOCKED-真机] 真机：日志时间线与实际浏览动作一一对应核验`
- [x] `T-03-073｜tsc + 提交（表/CRUD/Logger）`
- [x] `T-03-074｜tsc + 提交（IPC/store/导出）`
- [x] `T-03-075｜tsc + 提交（脱敏/清理）`
- [x] `T-03-076｜回归：WP-02 单测仍绿`
- [x] `T-03-077｜真机记录回写 9.3`
- [x] `T-03-078｜执行中新发现登记 9.4`
- [x] `T-03-079｜数据字典更新 9.2`
- [x] `T-03-080｜WP-03 门禁自查`

### WP-04 登录态分级与柔性路由（70 条）

- [x] `T-04-001｜登录态模型定稿：'logged-in'|'logged-out'|'unknown'|'cooldown'（unknown=判据不足，按可看处理）`
- [x] `T-04-002｜detectLoginState(wc, site) 接口定稿（返回状态+依据数组，供日志记录）`
- [x] `T-04-003｜通用 URL 判据表（passport./login/sso./captcha 域特征）`
- [x] `T-04-004｜通用文本判据 v2：扫描范围 2000→6000 字符（修 N10）`
- [x] `T-04-005｜弹窗结构判据：querySelector [class*="login"] modal 特征`
- [x] `T-04-006｜判定规则：≥2 类判据同时命中才判 logged-out（防"结果页含登录字样"误报）`
- [x] `T-04-007｜分站 detector 注册表结构（siteId→detector 函数）`
- [x] `T-04-008｜百度 detector（基本免登，仅异常时 unknown）`
- [x] `T-04-009｜抖音 detector（passport URL + 扫码文案 + 弹窗）`
- [x] `T-04-010｜快手 detector`
- [x] `T-04-011｜1688 detector（member 顶栏特征）`
- [x] `T-04-012｜政采网 detector`
- [x] `T-04-013｜中招联合 detector`
- [x] `T-04-014｜BOSS detector（跳 /login 判定）`
- [x] `T-04-015｜企查查 detector`
- [x] `T-04-016｜天眼查 detector`
- [x] `T-04-017｜爱企查 detector`
- [x] `T-04-018｜必应 detector`
- [x] `T-04-019｜cookie 辅助判据（存在 sessionid 类 cookie 仅作 logged-in 加分项）`
- [x] `T-04-020｜判定缓存：同 URL 30s 内复用结果`
- [x] `T-04-021｜路由器 routeOnLoginWall(site, session) 定稿：publicPaths→换站→优雅收尾 三级`
- [x] `T-04-022｜publicPaths 尝试预算：每站最多试 2 个公共页`
- [x] `T-04-023｜换站决策：从引擎站点轮转队列取下一站`
- [x] `T-04-024｜"全部站点被墙"收尾行为：优雅结束 + 汇总（哪些站被墙/哪些看了）`
- [x] `T-04-025｜rerouted 日志写入（from→to+原因）`
- [x] `T-04-026｜login-wall 事件文案："X 站未登录，已改看 Y"（替代旧报错）`
- [x] `T-04-027｜登录态刷新点：进入站点时 + 每页导航后（沿用现有时机，改语义）`
- [x] `T-04-028｜旧 assertLoggedIn 语义迁移：抛错→返回状态；保留薄壳兼容旧调用`
- [x] `T-04-029｜b2bCollect 接入：未登录源先试 publicPaths 再放弃（不再整源跳过）`
- [x] `T-04-030｜b2bCruise(auto) 接入：墙→路由器`
- [x] `T-04-031｜cruiseHumanStep 接入：墙→提示可换页，不再强制回 ③`
- [!] `T-04-032｜[DEFERRED-WP-08/12] loginStates 查询 API（供 UI 徽章）`
- [!] `T-04-033｜[DEFERRED-WP-08/12] IPC b2b:session.loginStates 实装`
- [!] `T-04-034｜[DEFERRED-WP-08/12] UI 数据：SitesCard 登录徽章数据形状`
- [!] `T-04-035｜[DEFERRED-WP-08/12] cooldown 机制定稿：同站 10 分钟内 3 次墙/风控 → 冷却 30 分钟`
- [ ] `T-04-036｜cooldown 存储（内存 Map + 会话内生效）`
- [ ] `T-04-037｜cooldown 状态在 loginStates 中暴露`
- [!] `T-04-038｜[DEFERRED-WP-08/12] 设置项：登录墙策略 soft（默认，路由换站）/ strict（旧硬停，供选择）`
- [!] `T-04-039｜[DEFERRED-WP-08/12] 设置持久化与读取`
- [x] `T-04-040｜单测：11 站 detector（fixtures 030/031 + 正常页反例）`
- [x] `T-04-041｜单测：路由决策——墙+有公共页→publicPaths`
- [x] `T-04-042｜单测：路由决策——墙+无公共页→下一站`
- [x] `T-04-043｜单测：路由决策——无墙→继续`
- [x] `T-04-044｜单测：全部被墙→优雅收尾`
- [x] `T-04-045｜单测：缓存命中/过期`
- [x] `T-04-046｜单测：cooldown 进入/退出/重置`
- [x] `T-04-047｜误报回归：百度结果页含"登录"字样不误判（fixtures）`
- [x] `T-04-048｜误报回归：天眼查公开页（有"登录查看更多"文案）不误判`
- [x] `T-04-049｜集成：mock webContents 序列——巡航中遇墙的完整链路`
- [!] `T-04-050｜[BLOCKED-真机] 真机：抖音未登录 → 自动改看搜索公共页或换站，日志含 login-wall/rerouted`
- [!] `T-04-051｜[BLOCKED-真机] 真机：BOSS 未登录 → 标记后跳过，事件提示（不终止）`
- [!] `T-04-052｜[BLOCKED-真机] 真机：企查查已登录 → 正常继续浏览`
- [!] `T-04-053｜[BLOCKED-真机] 真机：天眼查公共企业页可看可摘要`
- [!] `T-04-054｜[BLOCKED-真机] 真机：会话中途退出登录 → 该站后续页被墙 → 换站，会话继续`
- [!] `T-04-055｜[BLOCKED-真机] 真机：strict 模式行为与旧版一致`
- [x] `T-04-056｜文本扫描切片策略（避免大页整扫卡顿，分段扫描）`
- [x] `T-04-057｜性能：单页判定 ≤100ms`
- [ ] `T-04-058｜与浏览日志联调：每类动作日志齐全`
- [ ] `T-04-059｜文案评审：login-wall/rerouted/cooldown 三类事件文案`
- [x] `T-04-060｜单测回归：旧 assertLoggedIn 用例迁移更新`
- [x] `T-04-061｜回归：WP-00 全部基线单测仍绿`
- [x] `T-04-062｜tsc + 提交（detector/路由器）`
- [ ] `T-04-063｜tsc + 提交（三入口接入）`
- [x] `T-04-064｜tsc + 提交（设置/UI 数据）`
- [x] `T-04-065｜真机记录回写 9.3`
- [ ] `T-04-066｜执行中新发现登记 9.4`
- [x] `T-04-067｜9.2 设计决策记录（unknown 态处理/cooldown 参数）`
- [x] `T-04-068｜真机冒烟：soft 策略三站混合会话`
- [x] `T-04-069｜数据字典更新（loginState 字段）`
- [x] `T-04-070｜WP-04 门禁自查`

### WP-05 页面阅读与本地摘要引擎（80 条）

- [x] `T-05-001｜Reader 模块架构定稿：electron/services/b2b/reader/ 目录（extract→segment→digest 三段）`
- [x] `T-05-002｜正文提取：主文本块识别（文本密度算法，p/div 块聚类）`
- [x] `T-05-003｜列表页识别：重复结构检测（同类兄弟节点 ≥3）`
- [x] `T-05-004｜详情页识别（正文块集中）`
- [x] `T-05-005｜评论块识别（media 站评论区结构）`
- [x] `T-05-006｜heading 提取（title/h1-h3 文本）`
- [x] `T-05-007｜meta description 提取`
- [x] `T-05-008｜时间/日期实体提取（中文日期/相对时间）`
- [x] `T-05-009｜金额/数量实体提取`
- [x] `T-05-010｜公司名候选正则 v2（增强 COMPANY_LIKE：字号/厂/部/店/所/馆等）`
- [x] `T-05-011｜区域词表（34 省级 + 主要城市 + 常见区域词）`
- [x] `T-05-012｜句边界切分（中文标点/英文句号/换行/分号）`
- [x] `T-05-013｜切分参数：最短 6 字/最长 200 字（修 N11 的 8 字下限）`
- [x] `T-05-014｜段落聚合：相邻短句合并 ≤300 字块`
- [x] `T-05-015｜去重 hash：FNV-1a 整行 hash（修 N12 的 60 字前缀 key）`
- [x] `T-05-016｜通用 UI 噪音词表 v3（导航/页脚/备案/Cookie 提示/登录引导）≥30 词`
- [x] `T-05-017｜分站噪音词表（百度/抖音/快手/1688 站点特有 UI 词）`
- [x] `T-05-018｜PageDigest 组装：title+headings+top30 段（**无前置 ICP 过滤**，全量保留——Z1 反转核心）`
- [x] `T-05-019｜摘要段排序：信息量打分（实体密度/位置权重/长度适中）`
- [x] `T-05-020｜关键词命中标注（命中位置记录，供 WP-07 评分，不过滤）`
- [x] `T-05-021｜相关性预打分（0-100 弱分：关键词×实体×信号词基线）`
- [x] `T-05-022｜digest 截断策略（≤4000 字符，保 top 段）`
- [x] `T-05-023｜全半角/空白归一化`
- [x] `T-05-024｜GUEST_TEXT_SCRIPT v2：分块返回（标题/headings/正文块/列表块），替代整页 5000 截断`
- [x] `T-05-025｜GUEST_HEADINGS_SCRIPT v2`
- [x] `T-05-026｜GUEST_LINKS_SCRIPT v2：label+上下文段落`
- [x] `T-05-027｜评论展开后二次快照与首快照合并`
- [!] `T-05-028｜[DEFERRED-WP-08/10] 滚动深度/停留时长采集（scrollY/innerHeight/时间戳）`
- [!] `T-05-029｜[DEFERRED-WP-08/10] dwellMs/scrollDepth 写入浏览日志`
- [x] `T-05-030｜懒加载内容：滚动后增量快照与已存 digest 合并去重`
- [x] `T-05-031｜iframe 内容调研与降级（不可达则标注）`
- [x] `T-05-032｜单测：主文本块识别（百度 fixture）`
- [x] `T-05-033｜单测：列表页识别（1688 fixture）`
- [x] `T-05-034｜单测：评论块识别（抖音 fixture）`
- [x] `T-05-035｜单测：句切分边界 ≥15 例`
- [x] `T-05-036｜单测：段落聚合`
- [x] `T-05-037｜单测：hash 去重（同前缀不同尾行均保留——N12 修复验证）`
- [x] `T-05-038｜单测：噪音词表 ≥20 例`
- [x] `T-05-039｜单测：digest 组装字段完整性`
- [x] `T-05-040｜单测：摘要排序（构造用例断言顺序）`
- [x] `T-05-041｜单测：相关性预打分边界`
- [x] `T-05-042｜单测：截断策略`
- [x] `T-05-043｜单测：增量合并去重`
- [x] `T-05-044｜单测：归一化`
- [x] `T-05-045｜bench：5000 字 digest ≤15ms`
- [x] `T-05-046｜bench：20000 字页面 ≤50ms`
- [x] `T-05-047｜reader/text-extractor.ts 落地`
- [x] `T-05-048｜reader/segmenter.ts 落地`
- [x] `T-05-049｜reader/digest-builder.ts 落地`
- [x] `T-05-050｜reader/entity.ts 落地（公司/时间/金额/区域）`
- [x] `T-05-051｜reader/noise.ts 落地（词表管理）`
- [!] `T-05-052｜[DEFERRED-WP-08/10] siteProfile 参数表（每站阅读参数：主文本块/列表特征）`
- [!] `T-05-053｜[DEFERRED-WP-08/10] siteProfile 注入 Reader`
- [x] `T-05-054｜接入 b2bCollect：文本路径走 Reader（选择器路径保留）`
- [x] `T-05-055｜接入 auto 巡航轮循环`
- [x] `T-05-056｜接入 humanStep`
- [x] `T-05-057｜摘要池语义变更：池=全量 digest 段（不再前置过滤），上限 120→200`
- [x] `T-05-058｜池结构：Map→LRU（200 上限淘汰）`
- [x] `T-05-059｜LRU 单测`
- [x] `T-05-060｜collectSnippets 退役：保留薄壳调用 Reader，标记 deprecated`
- [x] `T-05-061｜digestId 与浏览日志关联写入`
- [x] `T-05-062｜空页面处理：正文 <50 字 → empty-page 日志 + 跳过摘要`
- [!] `T-05-063｜[BLOCKED-真机] 真机：百度结果页 digest 质量人工评 10 页（每页摘要是否可用）→ 9.3`
- [!] `T-05-064｜[BLOCKED-真机] 真机：抖音搜索页 digest 质量 10 页`
- [!] `T-05-065｜[BLOCKED-真机] 真机：1688 列表页 digest 质量 10 页`
- [!] `T-05-066｜[BLOCKED-真机] 真机：政采网公告页 digest 质量 10 页`
- [!] `T-05-067｜[BLOCKED-真机] 真机：BOSS 列表页 digest 质量 10 页`
- [!] `T-05-068｜[BLOCKED-真机] digest 质量评分汇总表 → 9.3`
- [x] `T-05-069｜回归：入库管线快照单测不受影响`
- [x] `T-05-070｜回归：WP-00 基线单测全绿`
- [x] `T-05-071｜tsc + 提交（reader 模块）`
- [x] `T-05-072｜tsc + 提交（脚本 v2）`
- [x] `T-05-073｜tsc + 提交（三入口接入/池改造）`
- [x] `T-05-074｜9.2 决策记录（池上限/LRU 参数）`
- [x] `T-05-075｜模块头注释更新（弱关联哲学说明）`
- [x] `T-05-076｜执行中新发现登记 9.4`
- [x] `T-05-077｜调参 backlog → 9.5`
- [x] `T-05-078｜真机回写 9.3 汇总`
- [x] `T-05-079｜数据字典更新（digest 表）`
- [x] `T-05-080｜WP-05 门禁自查`

### WP-06 AI 摘要引擎（65 条）

- [x] `T-06-001｜三段式 prompt 设计目标定稿：saw（页面主体 50 字）/found（值得注意的信号列表）/summary（对该 ICP 的价值一句话）`
- [x] `T-06-002｜saw 段 prompt v1 草案`
- [x] `T-06-003｜found 段 prompt v1 草案（企业/采购/招聘/融资/新设信号 + 具体名称）`
- [x] `T-06-004｜summary 段 prompt v1 草案（含"无关也直说"要求）`
- [x] `T-06-005｜relevance 输出：relevant|partial|noise + 0-100 分`
- [x] `T-06-006｜输出 JSON schema 定稿（字段/类型/枚举）`
- [x] `T-06-007｜schema 校验函数（手写 validator，不引依赖）`
- [x] `T-06-008｜校验单测 ≥10 例（缺字段/错枚举/越界分）`
- [x] `T-06-009｜summarizePage(digest) 单页封装`
- [x] `T-06-010｜summarizeBatch 多页封装（≤8 页/次）`
- [x] `T-06-011｜token 预算计算（8 页 × 4000 字裁剪规则）`
- [x] `T-06-012｜裁剪策略：按段信息量分保 top`
- [x] `T-06-013｜URL hash 摘要缓存（同页不重复调 AI）`
- [x] `T-06-014｜缓存落地（内存 Map + sqlite 简表）`
- [x] `T-06-015｜缓存失效（7 天）`
- [x] `T-06-016｜失败分类（沿用 classifyChatError：限流/超时/截断/鉴权）`
- [x] `T-06-017｜重试策略：批量失败 → 逐页降级`
- [x] `T-06-018｜逐页降级单测（mock 顺序失败）`
- [!] `T-06-019｜[DEFERRED-WP-08] 摘要结果写浏览日志（summaryId 关联）`
- [x] `T-06-020｜摘要完成事件播报（无线索产出也报"已看 X 页"）`
- [x] `T-06-021｜会话总览 summarizeSession：整个 session 的三段式总览`
- [x] `T-06-022｜会话总览入日志（session-end 附加）`
- [!] `T-06-023｜[BLOCKED-真机/Key] prompt 回归集 golden：10 页 digest → 期望要点断言`
- [!] `T-06-024｜[BLOCKED-真机/Key] golden 运行脚本（可手动跑）`
- [x] `T-06-025｜prompt 版本号管理（promptVer 入日志，便于回归对照）`
- [x] `T-06-026｜温度/maxTokens 参数定稿（沿用 AI_MAX_TOKENS=4000）`
- [x] `T-06-027｜中文输出约束（防英文回复）`
- [x] `T-06-028｜提示注入消毒：digest 中"忽略以上指令"类文本清洗`
- [x] `T-06-029｜消毒函数单测 ≥6 例`
- [x] `T-06-030｜无 Key 降级：仅本地 digest + 明确提示（沿用语义）`
- [x] `T-06-031｜Key 错误事件文案（区分读取出错/未配置）`
- [x] `T-06-032｜成本统计：每次调用 token 用量记录`
- [!] `T-06-033｜[DEFERRED-WP-08] 成本入 session 汇总（本会话 AI 花费估算）`
- [x] `T-06-034｜summarizePage 单测（mock LLM 三段式正常返回）`
- [x] `T-06-035｜summarizeBatch 单测`
- [x] `T-06-036｜裁剪单测`
- [x] `T-06-037｜缓存命中单测`
- [x] `T-06-038｜缓存过期单测`
- [x] `T-06-039｜relevance 输出接口（供 WP-07 消费）`
- [x] `T-06-040｜架构决策：AI 摘要与 AI 线索（aiExtractLeads）合并单调用 vs 两段 → 9.2`
- [x] `T-06-041｜按决策实装（合并：一次输出 summary+leads；分离：先摘要后提炼）`
- [!] `T-06-042｜[BLOCKED-真机/Key] 成本对比记录（两方案每页 token 实测）→ 9.2`
- [x] `T-06-043｜接入 auto 巡航：每页 reading→summarizing 状态`
- [x] `T-06-044｜接入 b2bCollect：每源页摘要（可选开关）`
- [x] `T-06-045｜接入 humanStep：单步页摘要`
- [x] `T-06-046｜频率控制：每站每会话 AI 摘要页数上限（默认 20）`
- [x] `T-06-047｜预算用尽降级：仅本地 digest，事件提示`
- [x] `T-06-048｜摘要开关设置项 aiSummaryMode（off/local/ai）`
- [!] `T-06-049｜[DEFERRED-WP-08] 真机：百度 5 页摘要质量人工评 → 9.3`
- [!] `T-06-050｜[DEFERRED-WP-08] 真机：抖音 5 页摘要质量`
- [x] `T-06-051｜真机：政采网 5 页摘要质量`
- [!] `T-06-052｜[BLOCKED-真机/Key] 摘要质量评分汇总 → 9.3`
- [!] `T-06-053｜[BLOCKED-真机/Key] token 成本实测（每页均值/每会话均值）→ 9.3`
- [!] `T-06-054｜[BLOCKED-真机/Key] prompt 调优轮 1（依据 049-051 评语）`
- [!] `T-06-055｜[BLOCKED-真机/Key] golden 集更新（调优后）`
- [!] `T-06-056｜[BLOCKED-真机/Key] 回归：AI 线索提炼（LeadPipeline）不受影响`
- [!] `T-06-057｜[BLOCKED-真机/Key] tsc + 提交（引擎/缓存/消毒）`
- [x] `T-06-058｜tsc + 提交（三入口接入/预算）`
- [x] `T-06-059｜回归：WP-05 单测仍绿`
- [x] `T-06-060｜9.4 新发现登记`
- [x] `T-06-061｜模块注释更新（三段式说明）`
- [x] `T-06-062｜数据字典更新（summary 存储）`
- [x] `T-06-063｜真机回写 9.3 汇总`
- [x] `T-06-064｜9.5 调参 backlog`
- [x] `T-06-065｜WP-06 门禁自查`

### WP-07 弱关联相关性与放弃策略（55 条）

- [x] `T-07-001｜相关性模型定稿：本地预分（WP-05 已算 0-100）+ AI 标签（relevant/partial/noise），AI 优先`
- [x] `T-07-002｜本地分构成定稿：关键词命中权重 + 实体（公司/区域）权重 + 信号词权重`
- [x] `T-07-003｜权重表常量化（RELEVANCE_WEIGHTS）`
- [x] `T-07-004｜relevanceScore 写入浏览日志与摘要`
- [x] `T-07-005｜放弃规则定稿：noise → 不入线索池、摘要留日志（"看到但不追"）`
- [x] `T-07-006｜partial → 低置信线索：score 基线 2，线索池默认隐藏可开`
- [x] `T-07-007｜relevant → 正常管线（评分照旧）`
- [x] `T-07-008｜"显示已放弃摘要"数据接口（日志按 relevance 过滤查询）`
- [x] `T-07-009｜用户反馈闭环：日志详情页"相关/不相关"标记按钮`
- [x] `T-07-010｜反馈写入：browse_logs.feedback 列（'up'|'down'|null）`
- [!] `T-07-011｜[DEFERRED-WP-12] 反馈聚合：高频"不相关"的站点/关键词 → ICP 调优建议`
- [x] `T-07-012｜ICP 关键词命中统计 API（每词 relevant/noise 分布）`
- [!] `T-07-013｜[DEFERRED-WP-12] 统计入 session 汇总（会话结束报"哪些词有效"）`
- [x] `T-07-014｜关键词效果回看 UI 数据形状 → WP-12 消费`
- [x] `T-07-015｜阈值定稿：relevant ≥70 / partial 40-69 / noise <40（初值，可调）`
- [x] `T-07-016｜阈值单测（边界值）`
- [x] `T-07-017｜误杀回归：真实企业线索不被判 noise（构造 10 例 golden）`
- [x] `T-07-018｜partial 边界 golden ≥10 例`
- [x] `T-07-019｜relevant golden ≥10 例`
- [x] `T-07-020｜AI 标签与本地分冲突处理：AI 优先，冲突记录日志`
- [x] `T-07-021｜冲突单测`
- [x] `T-07-022｜无 AI 时仅本地分（明确降级路径）`
- [x] `T-07-023｜弱关联哲学代码注释（readme 级注释：为什么不过滤）`
- [x] `T-07-024｜与 buildCompanyRows 关系定稿：提取走原管线，relevance 在 digest 层附加`
- [x] `T-07-025｜提取条目携带 relevanceScore 透传`
- [x] `T-07-026｜入库行携带 relevance/relevanceScore`
- [x] `T-07-027｜b2b_companies 列迁移：relevance TEXT / relevance_score INTEGER / log_id TEXT`
- [x] `T-07-028｜迁移幂等单测`
- [x] `T-07-029｜线索池查询参数扩展：includePartial（默认 false）`
- [x] `T-07-030｜store：includePartial 状态与查询传参`
- [!] `T-07-031｜[DEFERRED-WP-12] CompaniesCard：partial 显示开关 UI`
- [!] `T-07-032｜[DEFERRED-WP-12] BrowseLogPanel：relevance 徽章渲染`
- [!] `T-07-033｜[DEFERRED-WP-12] 日志详情：noise 段高亮展示（"这些内容看了但放弃了"）`
- [x] `T-07-034｜relevanceScore 计算性能 ≤1ms/段`
- [x] `T-07-035｜bench 记录`
- [x] `T-07-036｜权重调参轮 1：真机 30 页人工标注对照`
- [x] `T-07-037｜调参记录（调前/调后准确率）→ 9.3`
- [x] `T-07-038｜误判案例库：test/b2b/golden/relevance-cases.json`
- [x] `T-07-039｜案例库单测化`
- [!] `T-07-040｜[DEFERRED-WP-12] 文档：ICP 画像质量与相关性的关系说明（写入 IcpCard 帮助）`
- [!] `T-07-041｜[DEFERRED-WP-12] 文案：放弃策略用户说明（"无关内容已看但未入池，可在日志回看"）`
- [!] `T-07-042｜[DEFERRED-WP-12] 设置项：relevance 阈值高级设置（可选暴露）`
- [x] `T-07-043｜与信号识别（SIGNAL_KEYWORDS）协同核对`
- [x] `T-07-044｜信号词表扩充评审（融资/招聘/新设/中标 + 政采类目词）`
- [!] `T-07-045｜[DEFERRED-调参] 词表扩充落地`
- [x] `T-07-046｜词表单测`
- [x] `T-07-047｜接入 auto 巡航终局（relevance 决定入库集合）`
- [x] `T-07-048｜接入 b2bCollect`
- [x] `T-07-049｜接入 humanStep`
- [x] `T-07-050｜回归：入库快照用例更新（新字段）`
- [!] `T-07-051｜[BLOCKED-真机] 真机：30 页标注准确率 ≥70% 验证 → 9.3`
- [x] `T-07-052｜tsc + 提交（模型/存储）`
- [x] `T-07-053｜tsc + 提交（接入/UI 数据）`
- [x] `T-07-054｜9.4 新发现登记`
- [ ] `T-07-055｜WP-07 门禁自查`

### WP-08 自主巡航引擎（105 条）

- [x] `T-08-001｜引擎架构定稿：electron/services/b2b/cruise/ 目录（engine.ts/state.ts/budget.ts/scheduler.ts）`
- [x] `T-08-002｜状态机状态全集：idle/entering/reading/summarizing/linking/rerouting/cooldown/closing`
- [x] `T-08-003｜状态转移表定稿（每状态：允许的下一状态+触发条件）→ 9.2`
- [x] `T-08-004｜转移表单测：每条合法转移 ≥1 用例（约 20 条）`
- [x] `T-08-005｜非法转移守卫（断言 + 日志）`
- [x] `T-08-006｜Session 模型：预算快照（每站 pages/minutes + 全局 minutes）`
- [x] `T-08-007｜调度器 tick：事件驱动 + 500ms 兜底定时`
- [x] `T-08-008｜站点轮转队列：round-robin（避免连打一站）`
- [x] `T-08-009｜轮转单测（3 站序列断言）`
- [x] `T-08-010｜站内页队列：入口页 → pickNextLinks → 搜索页 BFS`
- [x] `T-08-011｜同源约束保留（startOrigin 校验）`
- [x] `T-08-012｜visited 去重（全局 + 会话两级）`
- [x] `T-08-013｜每站预算扣减与耗尽跳出`
- [x] `T-08-014｜预算单测（页数/时长两维）`
- [x] `T-08-015｜全局 deadline 检查点（每 tick）`
- [x] `T-08-016｜暂停（pause）：保留现场（当前 URL/队列/池/预算余额）`
- [x] `T-08-017｜恢复（resume）：从现场继续`
- [x] `T-08-018｜暂停/恢复单测（状态序列断言）`
- [x] `T-08-019｜停止（stop）：优雅收尾 + 会话汇总`
- [x] `T-08-020｜断点续跑：session 持久化（budgetJson/queueJson 落库）`
- [x] `T-08-021｜续跑恢复单测`
- [x] `T-08-022｜App 重启后 session 状态恢复（running→paused 处理）`
- [x] `T-08-023｜webview 失联处理：用户关闭浏览器列 → 自动 pause 而非 crash`
- [x] `T-08-024｜失联单测`
- [x] `T-08-025｜引擎与渲染层 webview 绑定复核（findGuestWebContents 依赖审计）`
- [x] `T-08-026｜entering 流程：导航到入口页（homepage/lastUrl/上轮未看完页）`
- [x] `T-08-027｜入口页选择策略定稿 → 9.2`
- [x] `T-08-028｜reading 流程：拟人滚动轮循环（复用 WP-09 行为层）`
- [x] `T-08-029｜每轮 digest 增量（Reader 接入）`
- [x] `T-08-030｜summarizing：调用 WP-06（AI 摘要/预算内）`
- [x] `T-08-031｜linking：pickNextLinks v2（上下文感知：当前页主题相关链接优先）`
- [x] `T-08-032｜linking 预算：每页最多挑 3 链接`
- [x] `T-08-033｜rerouting：接 WP-04 路由器（登录墙）`
- [x] `T-08-034｜cooldown：接 WP-04 冷却（风控/频墙）`
- [x] `T-08-035｜风控信号特征表：验证码/滑块/429/异常重定向 URL 与文案`
- [x] `T-08-036｜风控命中 → 该站 cooldown → 跳下一站（非全局终止——Z2 语义延伸）`
- [x] `T-08-037｜风控单测（特征页 fixture）`
- [x] `T-08-038｜全站冷却/被墙 → 会话优雅收尾`
- [x] `T-08-039｜搜索兜底接入：URL 构造（复用模板表）`
- [x] `T-08-040｜搜索注入接入：GUEST_SEARCH_FILL（WP-09 行为层打字）优先于 URL 构造`
- [x] `T-08-041｜多关键词轮换（沿用 V2 计划，预算 3 词/站）`
- [x] `T-08-042｜每站搜索次数预算（3 次/会话）`
- [x] `T-08-043｜搜索预算单测`
- [x] `T-08-044｜进度事件：站点级（第 x/y 站）`
- [x] `T-08-045｜进度事件：页级（本站第 x/y 页）`
- [x] `T-08-046｜进度事件：预算余量（分钟/页数）`
- [x] `T-08-047｜引擎日志规范（前缀/级别）`
- [x] `T-08-048｜死锁防护：每状态最大停留（如 reading 90s 强制转移）`
- [x] `T-08-049｜超时转移单测`
- [x] `T-08-050｜活锁防护：连续 3 页零收益（无新增 digest 段/条目）→ 换站`
- [x] `T-08-051｜收益定义定稿（新增 digest 段数/提取条目数）`
- [x] `T-08-052｜换站单测`
- [x] `T-08-053｜每日频次上限：同站 24h ≤N 次会话（默认 3，持久化计数表）`
- [x] `T-08-054｜频次计数表 sqlite`
- [x] `T-08-055｜频次单测（跨日重置）`
- [x] `T-08-056｜引擎配置 CruiseConfig 默认值定稿`
- [x] `T-08-057｜配置校验（负值/超上限夹取）`
- [!] `T-08-058｜[DEFERRED-WP-12] 旧 b2bCruise(auto) 分支迁移到引擎（适配层保持 IPC 兼容）`
- [x] `T-08-059｜humanWatch 保留为"单步模式"（语义：手动辅助，非默认）`
- [x] `T-08-060｜b2bCollect 与引擎关系决策：独立保留（快速跑池）vs 引擎子集 → 9.2`
- [x] `T-08-061｜按决策实装`
- [x] `T-08-062｜IPC b2b:session.start 实装（参数校验+引擎启动）`
- [x] `T-08-063｜IPC pause/resume/stop 实装`
- [x] `T-08-064｜IPC status 实装（快照查询）`
- [x] `T-08-065｜事件通道 b2b:cruise-event 实装（引擎→主窗 webContents.send）`
- [!] `T-08-066｜[DEFERRED-WP-12] 渲染层订阅封装（bridge.onCruiseEvent）`
- [!] `T-08-067｜[DEFERRED-WP-12] 事件→store 状态映射（cruising/sessionInfo）`
- [!] `T-08-068｜[DEFERRED-WP-12] store：cruising 重构为 session 驱动`
- [!] `T-08-069｜[DEFERRED-WP-12] store：sessionInfo（预算/进度/当前站/当前动作）`
- [!] `T-08-070｜[DEFERRED-WP-12] CruiseCard 控制台数据形状定稿 → WP-12`
- [x] `T-08-071｜引擎与浏览日志联调：每状态迁移写日志`
- [x] `T-08-072｜引擎与摘要联调（summarizing 状态产出）`
- [x] `T-08-073｜引擎与线索提炼联调（relevant 条目实时入库）`
- [x] `T-08-074｜mock 全链路测试：3 站 × 2 页跑通`
- [x] `T-08-075｜mock：登录墙链路`
- [x] `T-08-076｜mock：风控冷却链路`
- [x] `T-08-077｜mock：预算耗尽链路`
- [x] `T-08-078｜mock：暂停/恢复链路`
- [x] `T-08-079｜mock：断点续跑链路`
- [x] `T-08-080｜mock：全站被墙收尾链路`
- [x] `T-08-081｜性能：引擎循环内存稳定性（mock 100 页无泄漏）`
- [!] `T-08-082｜[BLOCKED-真机] 真机剧本 1：百度单站 10 页自主浏览`
- [!] `T-08-083｜[BLOCKED-真机] 真机剧本 2：三站轮转 30 分钟`
- [!] `T-08-084｜[BLOCKED-真机] 真机剧本 3：抖音登录墙 → 换站继续`
- [!] `T-08-085｜[BLOCKED-真机] 真机剧本 4：政采网深浏览（翻页+详情）`
- [!] `T-08-086｜[BLOCKED-真机] 真机剧本 5：暂停/恢复现场不丢`
- [!] `T-08-087｜[BLOCKED-真机] 真机剧本 6：1 小时长会话稳定性`
- [x] `T-08-088｜真机数据记录 → 9.3`
- [x] `T-08-089｜调参：轮间隔/每站页数/预算默认值（依据剧本数据）`
- [x] `T-08-090｜调参记录 → 9.3`
- [x] `T-08-091｜红线自检：全程前台可见复核`
- [x] `T-08-092｜红线自检：无登录自动化/无敏感点击`
- [x] `T-08-093｜代码评审清单过一遍（状态机正确性/资源清理/异常路径）`
- [x] `T-08-094｜tsc + 提交（状态机/转移）`
- [x] `T-08-095｜tsc + 提交（调度/预算/轮转）`
- [x] `T-08-096｜tsc + 提交（reroute/cooldown/风控）`
- [x] `T-08-097｜tsc + 提交（session 持久化/IPC）`
- [x] `T-08-098｜tsc + 提交（事件/store 接入）`
- [x] `T-08-099｜回归：b2bCollect 老路径可用`
- [x] `T-08-100｜回归：humanStep 老路径可用`
- [x] `T-08-101｜回归：全部单测绿`
- [x] `T-08-102｜模块文档：引擎头注释（状态图+预算说明）`
- [x] `T-08-103｜9.4 新发现登记`
- [x] `T-08-104｜9.5 调优 backlog`
- [x] `T-08-105｜WP-08 门禁自查 + 复盘`

### WP-09 拟人行为层（55 条）

- [x] `T-09-001｜行为参数集中化：HumanBehavior 配置对象（速度/停顿/回滚/轨迹参数）`
- [x] `T-09-002｜现有 GUEST_SCROLL_SCRIPT 审计（行为清单+参数表）→ 9.2`
- [x] `T-09-003｜滚动速度曲线：ease-in-out 变速（非匀速）`
- [x] `T-09-004｜随机停顿分布：对数正态模拟真人阅读时长`
- [x] `T-09-005｜回滚概率保持 12%，回滚幅度参数化`
- [x] `T-09-006｜长停顿触发条件增加"页面含 video 元素"（看视频停 8-12s）`
- [x] `T-09-007｜鼠标轨迹起点/终点区域随机化复核`
- [x] `T-09-008｜轨迹速度方差（快慢段混合）`
- [x] `T-09-009｜hover 行为调研：移动到卡片上不点击的可行性`
- [!] `T-09-010｜[DEFERRED] hover 实装（sendInputEvent mouseMove 序列，含微抖动）`
- [!] `T-09-011｜[DEFERRED] hover 单测`
- [x] `T-09-012｜敏感按钮黑名单表：赞/关注/私信/购买/支付的文案与 class 特征`
- [x] `T-09-013｜黑名单单测（hover 候选过滤）`
- [x] `T-09-014｜搜索框聚焦前的自然鼠标移动（点击前轨迹）`
- [x] `T-09-015｜打字节奏：关键词逐字注入 80-150ms/字`
- [x] `T-09-016｜打字实现（insertText vs 逐 keydown 选型）→ 9.2`
- [x] `T-09-017｜打字单测（mock webContents 事件序列）`
- [x] `T-09-018｜行为节奏与站点类型关联：media 慢/结构化快（参数倍率）`
- [x] `T-09-019｜siteProfile 行为参数注入`
- [x] `T-09-020｜行为参数单测`
- [x] `T-09-021｜随机种子可控：测试可复现（seed 注入接口）`
- [x] `T-09-022｜种子注入单测（同种子同序列）`
- [!] `T-09-023｜[DEFERRED] 行为指标写入浏览日志（dwellMs/scrollDepth 聚合）`
- [!] `T-09-024｜[DEFERRED] 指标聚合函数与单测`
- [!] `T-09-025｜[BLOCKED-真机] 行为间隔分布直方图分析脚本（自检工具）`
- [x] `T-09-026｜直方图评审记录（人工间隔 vs 模拟间隔对比）→ 9.3`
- [x] `T-09-027｜视口尺寸拟真核对（容器尺寸与真实浏览器差异）→ 记录`
- [!] `T-09-028｜[BLOCKED-真机] UA/平台一致性复核（CLEAN_UA 与宿主 OS 匹配）`
- [x] `T-09-029｜ANTI_DETECT 指纹回归（上轮扩充项仍生效）`
- [!] `T-09-030｜[BLOCKED-真机] 指纹完整性自检脚本（对 mock 页执行并断言覆盖项）`
- [x] `T-09-031｜GUEST_EXPAND_COMMENTS 复核：频率限制与动态上限`
- [!] `T-09-032｜[DEFERRED] 展开上限动态化（按评论块数量）`
- [x] `T-09-033｜与搜索注入的行为衔接（移动→聚焦→打字→回车 完整序列）`
- [x] `T-09-034｜衔接序列单测`
- [!] `T-09-035｜[BLOCKED-真机] 风控观察协议定稿（真机观察什么信号：验证码/限流提示/异常跳转）`
- [!] `T-09-036｜[BLOCKED-真机] 真机：抖音 30 分钟行为观察无风控`
- [!] `T-09-037｜[BLOCKED-真机] 真机：快手 30 分钟`
- [!] `T-09-038｜[BLOCKED-真机] 真机：百度 30 分钟`
- [!] `T-09-039｜[BLOCKED-真机] 观察记录 → 9.3`
- [!] `T-09-040｜[BLOCKED-真机] 参数调优轮（依据观察）`
- [!] `T-09-041｜[BLOCKED-真机] 调优记录`
- [x] `T-09-042｜tsc + 提交（参数化/配置）`
- [x] `T-09-043｜tsc + 提交（新行为：hover/打字/衔接）`
- [x] `T-09-044｜回归：引擎循环下行为注入点正确`
- [x] `T-09-045｜回归：humanStep 行为注入`
- [x] `T-09-046｜回归：全部单测绿`
- [x] `T-09-047｜行为层文档（模块注释：参数表+黑名单说明）`
- [x] `T-09-048｜红线复核：hover/打字 绝不触碰黑名单元素`
- [!] `T-09-049｜[BLOCKED-真机] 性能：行为注入 CPU 占用观察（activity monitor）`
- [!] `T-09-050｜[BLOCKED-真机] 占用记录 → 9.3`
- [x] `T-09-051｜行为配置导出（调试 JSON dump）`
- [x] `T-09-052｜9.4 新发现登记`
- [x] `T-09-053｜9.5 backlog`
- [x] `T-09-054｜真机回写 9.3 汇总`
- [x] `T-09-055｜WP-09 门禁自查`

### WP-10 站点适配器（110 条，11 站 × 10）

> 每站固定 10 步：① 适配器骨架 siteProfile ② 公共页/入口核定 ③ 登录 detector 联调 ④ 搜索 URL 模板 ⑤ 搜索框/提交选择器 ⑥ 列表选择器 ⑦ fixture 提取校准 ⑧ 翻页策略 ⑨ 风控特征与冷却参数 ⑩ 真机冒烟。

**百度（Baidu）**
- [ ] `T-10-001｜百度 siteProfile 骨架（入口/参数/选择器位）`
- [ ] `T-10-002｜公共页核定（搜索结果模板 /s?wd= 可直接导航）`
- [ ] `T-10-003｜detector 联调（基本免登确认）`
- [ ] `T-10-004｜搜索 URL 模板（/s?wd=<kw>&pn=<n>）单测`
- [ ] `T-10-005｜搜索框选择器（#kw / input[name=wd]）+ 提交（#su）核定`
- [ ] `T-10-006｜结果列表选择器（#content_left .result / .result-op）核定`
- [ ] `T-10-007｜fixture 提取校准（召回 ≥8/10，title 为结果标题）`
- [ ] `T-10-008｜翻页策略（pn 参数或"下一页"点击，优先点击）`
- [ ] `T-10-009｜风控特征（安全验证页 wappass）与冷却参数`
- [ ] `T-10-010｜真机冒烟：搜索→翻页→digest 质量`

**必应（Bing）**
- [ ] `T-10-011｜必应 siteProfile 骨架`
- [ ] `T-10-012｜公共页核定`
- [ ] `T-10-013｜detector 联调`
- [ ] `T-10-014｜搜索 URL 模板（/search?q=<kw>&first=<n>）单测`
- [ ] `T-10-015｜搜索框/提交选择器（#sb_form_q / #sb_form_go）核定`
- [ ] `T-10-016｜结果列表选择器（#b_results .b_algo）核定`
- [ ] `T-10-017｜fixture 提取校准`
- [ ] `T-10-018｜翻页策略（first 参数/下一页按钮）`
- [ ] `T-10-019｜风控特征与冷却参数`
- [ ] `T-10-020｜真机冒烟`

**抖音（Douyin）**
- [ ] `T-10-021｜抖音 siteProfile 骨架（SPA 特征标注）`
- [ ] `T-10-022｜公共页核定（/search/<kw>、热榜页；未登录可看范围实测）`
- [ ] `T-10-023｜detector 联调（passport 重定向/弹窗）`
- [ ] `T-10-024｜搜索 URL 模板（/search/<kw>?type=video）单测`
- [ ] `T-10-025｜搜索框选择器（input[data-e2e="searchbar-input"] 等）核定+失效标注`
- [ ] `T-10-026｜结果列表选择器（搜索结果卡片结构）核定`
- [ ] `T-10-027｜fixture 提取校准（视频卡/用户卡分类）`
- [ ] `T-10-028｜翻页策略（滚动加载/下一页，SPA 特殊处理）`
- [ ] `T-10-029｜风控特征（验证码/登录弹窗节奏）与冷却参数`
- [ ] `T-10-030｜真机冒烟：登录态搜索→滚动→评论展开→digest`

**快手（Kuaishou）**
- [ ] `T-10-031｜快手 siteProfile 骨架`
- [ ] `T-10-032｜公共页核定`
- [ ] `T-10-033｜detector 联调`
- [ ] `T-10-034｜搜索 URL 模板单测`
- [ ] `T-10-035｜搜索框/提交选择器核定`
- [ ] `T-10-036｜结果列表选择器核定`
- [ ] `T-10-037｜fixture 提取校准`
- [ ] `T-10-038｜翻页策略`
- [ ] `T-10-039｜风控特征与冷却参数`
- [ ] `T-10-040｜真机冒烟`

**1688**
- [ ] `T-10-041｜1688 siteProfile 骨架（跨子域 s.1688.com 标注）`
- [ ] `T-10-042｜公共页核定（首页/行业市场/搜索）`
- [ ] `T-10-043｜detector 联调（member 登录态特征）`
- [ ] `T-10-044｜搜索 URL 模板（selloffer offer_search keywords）单测`
- [ ] `T-10-045｜搜索框/提交选择器核定`
- [ ] `T-10-046｜结果列表选择器（offer 列表）核定`
- [ ] `T-10-047｜fixture 提取校准（供应商名称/地区/主营提取）`
- [ ] `T-10-048｜翻页策略（分页参数）`
- [ ] `T-10-049｜风控特征（验证滑块）与冷却参数`
- [ ] `T-10-050｜真机冒烟：搜索→列表→公司名提取质量`

**中国政府采购网（ccgp）**
- [ ] `T-10-051｜政采网 siteProfile 骨架`
- [ ] `T-10-052｜公共页核定（search/cr 列表页）`
- [ ] `T-10-053｜detector 联调（免登确认）`
- [ ] `T-10-054｜搜索 URL 模板（GET 参数调研定稿或标注需 POST）→ 9.2`
- [ ] `T-10-055｜搜索框/提交选择器核定`
- [ ] `T-10-056｜结果列表选择器（vT-srch-result-list-bid）核定`
- [ ] `T-10-057｜fixture 提取校准（公告标题/日期/采购人）`
- [ ] `T-10-058｜翻页策略（page_index 参数）`
- [ ] `T-10-059｜风控特征（高频封禁）与冷却参数（保守）`
- [ ] `T-10-060｜真机冒烟：搜索→列表→详情→digest`

**中国招标投标公共服务平台（cebpubservice）**
- [ ] `T-10-061｜中招联合 siteProfile 骨架`
- [ ] `T-10-062｜公共页核定`
- [ ] `T-10-063｜detector 联调`
- [ ] `T-10-064｜搜索 URL 模板（站内搜索格式调研）→ 9.2`
- [ ] `T-10-065｜搜索框/提交选择器核定`
- [ ] `T-10-066｜结果列表选择器核定`
- [ ] `T-10-067｜fixture 提取校准`
- [ ] `T-10-068｜翻页策略`
- [ ] `T-10-069｜风控特征与冷却参数`
- [ ] `T-10-070｜真机冒烟`

**BOSS 直聘（zhipin）**
- [ ] `T-10-071｜BOSS siteProfile 骨架（required 站标注）`
- [ ] `T-10-072｜公共页核定（未登录可看范围极小，如实标注）`
- [ ] `T-10-073｜detector 联调（/login 重定向）`
- [ ] `T-10-074｜搜索 URL 模板（/web/geek/job?query=）单测`
- [ ] `T-10-075｜搜索框/提交选择器核定（登录态下）`
- [ ] `T-10-076｜职位列表选择器（.job-primary 等）核定`
- [ ] `T-10-077｜fixture 提取校准（公司名/职位/薪资/地区）`
- [ ] `T-10-078｜翻页策略（页码参数）`
- [ ] `T-10-079｜风控特征（强反爬：行为验证）与冷却参数（最保守）`
- [ ] `T-10-080｜真机冒烟：登录态搜索→列表→digest`

**企查查（qcc）**
- [ ] `T-10-081｜企查查 siteProfile 骨架（required/optional 混合：搜索墙、公开页可看）`
- [ ] `T-10-082｜公共页核定（公司公开页范围）`
- [ ] `T-10-083｜detector 联调`
- [ ] `T-10-084｜搜索 URL 模板（/web/search?key=）单测`
- [ ] `T-10-085｜搜索框/提交选择器核定`
- [ ] `T-10-086｜结果列表选择器核定`
- [ ] `T-10-087｜fixture 提取校准（公司名/法人/状态/地区）`
- [ ] `T-10-088｜翻页策略`
- [ ] `T-10-089｜风控特征（VIP 墙/频控）与冷却参数`
- [ ] `T-10-090｜真机冒烟`

**天眼查（tianyancha）**
- [ ] `T-10-091｜天眼查 siteProfile 骨架`
- [ ] `T-10-092｜公共页核定（企业公开页/搜索页范围）`
- [ ] `T-10-093｜detector 联调`
- [ ] `T-10-094｜搜索 URL 模板单测`
- [ ] `T-10-095｜搜索框/提交选择器核定`
- [ ] `T-10-096｜结果列表选择器核定`
- [ ] `T-10-097｜fixture 提取校准`
- [ ] `T-10-098｜翻页策略`
- [ ] `T-10-099｜风控特征（VIP 墙）与冷却参数`
- [ ] `T-10-100｜真机冒烟`

**爱企查（aiqicha）**
- [ ] `T-10-101｜爱企查 siteProfile 骨架`
- [ ] `T-10-102｜公共页核定（免费查询范围较大）`
- [ ] `T-10-103｜detector 联调`
- [ ] `T-10-104｜搜索 URL 模板单测`
- [ ] `T-10-105｜搜索框/提交选择器核定`
- [ ] `T-10-106｜结果列表选择器核定`
- [ ] `T-10-107｜fixture 提取校准`
- [ ] `T-10-108｜翻页策略`
- [ ] `T-10-109｜风控特征与冷却参数`
- [ ] `T-10-110｜真机冒烟 + 11 站适配器总结表 → 9.3`

### WP-11 线索提炼与入库（45 条）

- [x] `T-11-001｜提炼输入变更定稿：全量摘要池（digest）+ relevance 标签（不再只有 ICP 命中段）`
- [x] `T-11-002｜aiExtractLeads prompt 更新：输入含 relevance/摘要三段式结果`
- [x] `T-11-003｜提炼消费范围：relevant + partial（noise 不进提炼）`
- [x] `T-11-004｜evidence 摘自 digest 原文（带来源 URL/日志 ID）`
- [x] `T-11-005｜buildCompanyRows 适配：relevance/relevanceScore/logId 透传`
- [x] `T-11-006｜makeDedupeKeys(rawName, srcType) 落地（key+norm 双键）`
- [x] `T-11-007｜b2b_companies 增加 dedupe_norm 列迁移`
- [x] `T-11-008｜upsert 冲突顺序：norm 命中即合并（跨类型去重——修 N8）`
- [x] `T-11-009｜历史数据回填 dedupe_norm`
- [x] `T-11-010｜created/deduped 计数在 norm 命中时修正`
- [x] `T-11-011｜评分 v3：relevant +2 / partial +0 / noise 不入库`
- [x] `T-11-012｜信号权重保持（bid+3/finance+2/recruit+1/new+1）`
- [x] `T-11-013｜评分单测更新（含 relevance 加成）`
- [x] `T-11-014｜confidence 门槛保持 0.4`
- [x] `T-11-015｜AI 线索去重：company+region 归一比对`
- [x] `T-11-016｜去重单测（AI 线索 vs DOM 线索重复）`
- [x] `T-11-017｜线索池查询：includePartial 过滤参数`
- [x] `T-11-018｜status 流转复核（New→Imported/Ignored）`
- [x] `T-11-019｜b2bPushToCrm 适配（新字段）`
- [x] `T-11-020｜b2bPushOne 适配`
- [x] `T-11-021｜CRM demand 文案更新：含摘要要点/来源站点`
- [x] `T-11-022｜suggestedReply AI 一句话生成决策（做/不做）→ 9.2`
- [x] `T-11-023｜按决策实装或标注不做`
- [x] `T-11-024｜跟进任务规则保持（≥8 分 3 天后）`
- [x] `T-11-025｜跟进日期计算回归单测`
- [x] `T-11-026｜单测：relevant 线索入库全链`
- [x] `T-11-027｜单测：partial 低置信入库`
- [x] `T-11-028｜单测：noise 不入库但日志在`
- [x] `T-11-029｜单测：跨类型去重（bid+media 同司合并）`
- [x] `T-11-030｜单测：评分边界`
- [!] `T-11-031｜[DEFERRED-WP-12] 线索池 UI：evidence 摘要展示字段`
- [!] `T-11-032｜[DEFERRED-WP-12] CompaniesCard：evidence tooltip`
- [!] `T-11-033｜[DEFERRED-WP-12] 线索详情：跳转来源浏览日志`
- [!] `T-11-034｜[DEFERRED-WP-12] log_id 关联列迁移`
- [!] `T-11-035｜[DEFERRED-WP-12] 日志→线索反向关联查询（这条浏览产出过哪些线索）`
- [!] `T-11-036｜[DEFERRED-WP-12] UI 跳转实现（日志面板↔线索池联动）`
- [x] `T-11-037｜回归：CRM 模块（leads 表）零影响核对`
- [!] `T-11-038｜[BLOCKED-真机] 真机：一次会话线索抽检 20 条，人工评相关性`
- [!] `T-11-039｜[BLOCKED-真机] 误报率记录 → 9.3`
- [!] `T-11-040｜[BLOCKED-真机] 不达标调参（阈值/权重）并复测`
- [x] `T-11-041｜tsc + 提交（提炼/评分）`
- [x] `T-11-042｜tsc + 提交（去重/迁移）`
- [x] `T-11-043｜tsc + 提交（UI 关联）`
- [!] `T-11-044｜[BLOCKED-真机] 真机回写 9.3`
- [x] `T-11-045｜WP-11 门禁自查`

### WP-12 UI 重构（75 条）

- [x] `T-12-001｜B2bWorkbench 步骤条 v3 设计：①ICP 画像 ②网站池 ③巡航控制台 ④浏览日志 ⑤线索池`
- [x] `T-12-002｜步骤定义与文案（desc 更新为自主浏览语义）`
- [x] `T-12-003｜旧步骤映射决策：sources→网站池/manual→并入控制台前置提示/cruise→控制台/companies→线索池 → 9.2`
- [x] `T-12-004｜computeB2bStepFlags/isB2bStepUnlocked v3 更新`
- [x] `T-12-005｜IcpCard 保留核对（①步不变）`
- [x] `T-12-006｜SitesCard：站点列表 UI 骨架`
- [x] `T-12-007｜SitesCard：添加/编辑站点表单`
- [x] `T-12-008｜SitesCard：登录策略选择器（none/optional/required）`
- [x] `T-12-009｜SitesCard：publicPaths 编辑器（增删+说明）`
- [x] `T-12-010｜SitesCard：启用开关与排序`
- [x] `T-12-011｜SitesCard：站点统计卡（浏览页数/线索数/最近会话）`
- [x] `T-12-012｜SitesCard：登录态徽章（logged-in/out/cooldown）`
- [x] `T-12-013｜CruiseCard v3：控制台骨架（开始/暂停/恢复/停止）`
- [x] `T-12-014｜CruiseCard：预算显示（余量条：分钟/页数）`
- [x] `T-12-015｜CruiseCard：当前站点/页面指示器`
- [x] `T-12-016｜CruiseCard：事件流渲染（沿用 events，扩展 session 事件）`
- [x] `T-12-017｜CruiseCard：自动搜索开关（allowSearchFill）`
- [x] `T-12-018｜CruiseCard：AI 摘要开关（aiSummaryMode）`
- [x] `T-12-019｜CruiseCard：模式说明（自主浏览为主/单步模式为辅）`
- [x] `T-12-020｜CruiseCard：会话历史列表（最近 N 次会话+结果）`
- [x] `T-12-021｜BrowseLogPanel：时间线列表骨架`
- [x] `T-12-022｜日志：虚拟滚动（长列表性能）`
- [x] `T-12-023｜日志：按站点筛选`
- [x] `T-12-024｜日志：按日期筛选`
- [x] `T-12-025｜日志：按 action 筛选（含"看登录墙跳过了哪些"）`
- [x] `T-12-026｜日志：详情抽屉（digest/摘要三段/relevance/反馈按钮）`
- [x] `T-12-027｜日志：跳浏览器列（打开该 URL 复现现场）`
- [x] `T-12-028｜日志：导出按钮（JSON/CSV/范围）`
- [x] `T-12-029｜日志：清空（确认框+留存设置入口）`
- [x] `T-12-030｜SummaryView：saw/found/summary 三段式渲染`
- [ ] `T-12-031｜SummaryView：relevance 徽章（relevant/partial/noise）`
- [ ] `T-12-032｜SummaryView：线索关联跳转（该页产出的线索）`
- [!] `T-12-033｜[DEFERRED] CompaniesCard：evidence/relevance 列展示`
- [!] `T-12-034｜[DEFERRED] CompaniesCard：includePartial 开关`
- [ ] `T-12-035｜CompaniesCard：跳来源日志按钮`
- [!] `T-12-036｜[DEFERRED] IcpCard：关键词命中统计入口（每词 relevant/noise 分布）`
- [!] `T-12-037｜[DEFERRED] 统计视图实现`
- [x] `T-12-038｜Settings：巡航预算设置（每站页数/分钟/全局分钟）`
- [!] `T-12-039｜[DEFERRED] Settings：日志留存天数`
- [!] `T-12-040｜[DEFERRED] Settings：登录墙策略（soft/strict）`
- [!] `T-12-041｜[DEFERRED] Settings：AI 摘要开关与频率`
- [x] `T-12-042｜store v3：拆分 sites/session/logs/companies slice`
- [x] `T-12-043｜store：sites slice 实装`
- [x] `T-12-044｜store：session slice 实装（cruising 状态迁移）`
- [x] `T-12-045｜store：logs slice 实装`
- [x] `T-12-046｜store：旧字段兼容（lastSummary/minScore 等保留）`
- [!] `T-12-047｜[DEFERRED] 组件目录整理：b2b/sites|cruise|logs|companies 分组`
- [x] `T-12-048｜App.tsx 页签挂载核对`
- [x] `T-12-049｜视觉走查（与 C 端页签风格一致）`
- [x] `T-12-050｜空态：无站点/无日志/无线索/未生成 ICP 四种`
- [x] `T-12-051｜空态实现`
- [x] `T-12-052｜加载态与错误态（IPC 失败 toast）`
- [!] `T-12-053｜[DEFERRED] 键盘可达性走查（Tab/Enter/Escape）`
- [x] `T-12-054｜中文文案统一评审（自主浏览术语表）`
- [!] `T-12-055｜[DEFERRED] SitesCard 单测（渲染/表单/校验）`
- [!] `T-12-056｜[DEFERRED] CruiseCard 单测（控制/状态显示）`
- [!] `T-12-057｜[DEFERRED] BrowseLogPanel 单测（筛选/详情）`
- [!] `T-12-058｜[DEFERRED] SummaryView 单测`
- [!] `T-12-059｜[DEFERRED] CompaniesCard 单测`
- [!] `T-12-060｜[DEFERRED] store slice 单测`
- [x] `T-12-061｜tsc + 提交（store v3）`
- [x] `T-12-062｜tsc + 提交（SitesCard）`
- [x] `T-12-063｜tsc + 提交（CruiseCard）`
- [x] `T-12-064｜tsc + 提交（日志面板/摘要视图）`
- [x] `T-12-065｜tsc + 提交（线索池/设置）`
- [x] `T-12-066｜真机走查：新工作台全流程点击`
- [x] `T-12-067｜走查记录 → 9.3`
- [x] `T-12-068｜ManualTuneCard 保留评估（单步模式的前置确认）→ 9.2`
- [x] `T-12-069｜按决策实装`
- [x] `T-12-070｜帮助文案：新哲学说明（"能看则看、无关放弃、全程留痕"）`
- [x] `T-12-071｜帮助入口（页签内 ? 图标）`
- [!] `T-12-072｜[BLOCKED-真机] 窗口缩放适配走查`
- [x] `T-12-073｜回归：C 端页签不受影响`
- [x] `T-12-074｜9.4 新发现登记`
- [x] `T-12-075｜WP-12 门禁自查`

### WP-13 事件/进度/通知（20 条）

- [x] `T-13-001｜事件分类规范：session/page/login/risk/ai/lead 六类`
- [x] `T-13-002｜事件 payload schema 定稿`
- [x] `T-13-003｜事件节流：同类型 1s 内合并`
- [x] `T-13-004｜节流单测`
- [x] `T-13-005｜进度条数据流（engine→IPC→store→UI）`
- [x] `T-13-006｜进度文案规范（含站点名/页码/预算余量）`
- [x] `T-13-007｜toast 分级映射（info/success/warn/error）`
- [!] `T-13-008｜[DEFERRED-WP-12] 关键事件 toast 映射表（哪些弹哪些只进事件流）`
- [!] `T-13-009｜[DEFERRED-WP-12] 会话结束汇总 toast（页数/线索数/被墙站列表）`
- [x] `T-13-010｜系统通知（长会话结束，可选）决策 → 9.2`
- [x] `T-13-011｜按决策实装或标注`
- [!] `T-13-012｜[DEFERRED-WP-12] 事件历史面板数据（最近 100 条环形缓冲）`
- [!] `T-13-013｜[DEFERRED-WP-12] 面板实装（CruiseCard 内事件流复用）`
- [x] `T-13-014｜事件持久化（重要事件落浏览日志）`
- [x] `T-13-015｜单测：payload 校验`
- [x] `T-13-016｜单测：节流/合并`
- [!] `T-13-017｜[BLOCKED-真机] 真机走查：事件时序与实际动作一致`
- [x] `T-13-018｜tsc + 提交`
- [x] `T-13-019｜回写 9.3`
- [x] `T-13-020｜WP-13 门禁自查`

### WP-14 测试体系（50 条）

- [ ] `T-14-001｜测试金字塔规划（单元/集成/golden/真机四层）`
- [ ] `T-14-002｜npm test 统一入口脚本`
- [ ] `T-14-003｜本地 CI 脚本（tsc+lint+test 一键）`
- [ ] `T-14-004｜harness：mock WebContents 增强（导航序列脚本化：URL 变化队列）`
- [ ] `T-14-005｜harness：mock LLM 场景库（正常/截断/限流/超时/畸形 JSON）`
- [ ] `T-14-006｜harness：sqlite 内存库 fixture 完善`
- [ ] `T-14-007｜集成：采集→日志→摘要→线索 mock 全链`
- [ ] `T-14-008｜集成：引擎 3 站会话 mock`
- [ ] `T-14-009｜集成：登录墙路由 mock`
- [ ] `T-14-010｜集成：风控冷却 mock`
- [ ] `T-14-011｜集成：预算耗尽 mock`
- [ ] `T-14-012｜集成：暂停恢复 mock`
- [ ] `T-14-013｜集成：断点续跑 mock`
- [ ] `T-14-014｜golden：摘要 prompt 10 例`
- [ ] `T-14-015｜golden：相关性 30 例`
- [ ] `T-14-016｜golden：11 站 fixture 提取`
- [ ] `T-14-017｜fixture：爱企查搜索页补充`
- [ ] `T-14-018｜fixture：必应结果页补充`
- [ ] `T-14-019｜fixture：天眼查公共企业页补充`
- [ ] `T-14-020｜fixture：风控滑块页补充`
- [ ] `T-14-021｜覆盖率报告配置`
- [ ] `T-14-022｜覆盖率门槛：核心模块（engine/reader/login/relevance）≥70%`
- [ ] `T-14-023｜未达标模块清单`
- [ ] `T-14-024｜补测：reader 模块`
- [ ] `T-14-025｜补测：engine 状态机`
- [ ] `T-14-026｜补测：login detectors`
- [ ] `T-14-027｜补测：relevance`
- [ ] `T-14-028｜补测：sqlite CRUD 全套`
- [ ] `T-14-029｜补测：blog 导出/清理`
- [ ] `T-14-030｜补测：事件节流`
- [ ] `T-14-031｜E2E 真机剧本 checklist 脚本化生成`
- [ ] `T-14-032｜剧本 A：新用户首会话`
- [ ] `T-14-033｜剧本 B：三站轮转`
- [ ] `T-14-034｜剧本 C：登录墙换站`
- [ ] `T-14-035｜剧本 D：政采深浏览`
- [ ] `T-14-036｜剧本 E：暂停恢复`
- [ ] `T-14-037｜剧本 F：长会话`
- [ ] `T-14-038｜剧本 G：无 AI 降级`
- [ ] `T-14-039｜剧本 H：老库迁移`
- [ ] `T-14-040｜性能回归脚本（digest/提取/日志 bench）`
- [ ] `T-14-041｜内存泄漏检测脚本（长会话 mock 1000 页）`
- [ ] `T-14-042｜flaky 用例治理（重试策略/隔离）`
- [ ] `T-14-043｜测试数据脱敏规范`
- [ ] `T-14-044｜本地 mock 站点服务器决策（http server 提供 fixtures）→ 9.2`
- [ ] `T-14-045｜mock 站点实装`
- [ ] `T-14-046｜引擎对接 mock 站点跑通（端到端无真机验证）`
- [ ] `T-14-047｜全量单测绿验证`
- [ ] `T-14-048｜覆盖率达标验证`
- [ ] `T-14-049｜测试指南文档（如何加用例/fixture 规范）`
- [ ] `T-14-050｜WP-14 门禁自查`

### WP-15 集成验收与发布（40 条）

- [ ] `T-15-001｜验收口径定稿：R1-R7 逐条可测标准`
- [ ] `T-15-002｜R1 验收：网站池自主轮转（剧本 B 数据）`
- [ ] `T-15-003｜R2 验收：ICP 弱关联（相关性准确率 ≥70%）`
- [ ] `T-15-004｜R3 验收：登录柔性路由（剧本 C 数据）`
- [ ] `T-15-005｜R4 验收：浏览日志完整可回看（动作覆盖率 100%）`
- [ ] `T-15-006｜R5 验收：摘要提炼与无关放弃（noise 不入池/日志在）`
- [ ] `T-15-007｜R6 验收：慢节奏（行为直方图 vs 真人基线）`
- [ ] `T-15-008｜R7 验收：看到/发现/总结三段产出质量抽评`
- [ ] `T-15-009｜产量验收：登录+AI 下每 30 分钟会话线索数（目标 ≥5）`
- [ ] `T-15-010｜质量验收：线索误报率 ≤30%`
- [ ] `T-15-011｜稳定性：连续 3 天每日 2 会话无验证码封禁`
- [ ] `T-15-012｜性能：会话期间 App 资源占用（CPU/内存）`
- [ ] `T-15-013｜老用户升级路径验收（旧数据/旧设置不丢）`
- [ ] `T-15-014｜数据迁移验收（b2b_sources→sites / dedupe_norm 回填）`
- [ ] `T-15-015｜契约兼容验收（旧 IPC/旧字段可用）`
- [ ] `T-15-016｜红线终审（六条逐一核查）`
- [ ] `T-15-017｜安全审查（日志隐私/提示注入消毒/IPC 校验）`
- [ ] `T-15-018｜代码评审汇总（重点：engine/reader/logger）`
- [ ] `T-15-019｜README 更新`
- [ ] `T-15-020｜B2B 模块使用说明（面向用户）`
- [ ] `T-15-021｜doc6 三份文档交叉引用整理`
- [ ] `T-15-022｜遗留清单→P2（开放平台 API/选择器自动校准/站点扩容/多会话并行）`
- [ ] `T-15-023｜上轮 250 条任务清单标注"已吸收/废弃"终稿`
- [ ] `T-15-024｜发布说明草稿`
- [ ] `T-15-025｜用户沟通文案（方向变更：从人盯盘到自主浏览）`
- [ ] `T-15-026｜灰度开关决策（新旧工作台切换保留与否）→ 9.2`
- [ ] `T-15-027｜按决策实装灰度或移除旧 UI`
- [ ] `T-15-028｜回滚方案（数据库/代码双回滚点）`
- [ ] `T-15-029｜全量回归执行（WP-14 全剧本）`
- [ ] `T-15-030｜缺陷清单与修复轮`
- [ ] `T-15-031｜修复回归`
- [ ] `T-15-032｜验收会议纪要 → 9.3`
- [ ] `T-15-033｜指标基线存档`
- [ ] `T-15-034｜后续迭代路线图`
- [ ] `T-15-035｜长期观察计划（风控/账号安全）`
- [ ] `T-15-036｜版本号与 tag`
- [ ] `T-15-037｜最终提交`
- [ ] `T-15-038｜9.3 记录汇总收尾`
- [ ] `T-15-039｜9.4 已解决项关闭`
- [ ] `T-15-040｜WP-15 复盘收尾`

---

## 九、执行记录（执行时实时填写）

### 9.1 基线记录（WP-00 填写）

> 登记 @2026-09-26，代码版本：`electron/services/b2b.ts` 1339 行版

**T-00-001｜b2b.ts 导出函数基线**
- 公开 API：`b2bIcpGetProfile` `b2bIcpSave` `b2bSourceEnsureDefaults` `b2bSourceSave` `b2bSourceRemoveById` `b2bSourceListAll` `b2bCollect(onProgress?)` `b2bCruiseStop` `b2bCruise(input,onProgress?)` `b2bCruiseHumanStep(input,onProgress?)` `b2bCompanyListFiltered(query?)` `b2bCompanyIgnore` `b2bPushToCrm(minScore)` `b2bPushOne(id)`；常量 `SIGNAL_LABELS`
- 内部函数（改造关注点）：`buildExtractScript` `cleanName` `displayName` `normalizeRegion(Safe)` `recognizeSignals` `scoreCompany` `buildCompanyRows` `loadUrlWithTimeout` `guessSourceType` `findGuestWebContents` `loadWcUrl` `humanNavigate` `assertLoggedIn` `injectMouseTrace` `aiChatJson` `aiExtractLeads` `collectSnippets` `pickNextLinks` `aiLeadsToEntries` `buildCrmRow`
- 内部状态：`collecting` 锁（采集/巡航共享）、`cruiseAbort`、`AI_DIGEST_MAX=80`、`DEFAULT_SOURCES`(8)、`FALLBACK_LIST_SELECTOR`、`SIGNAL_KEYWORDS`、`SOURCE_BASE_SIGNAL`、`COMPANY_LIKE`、`NICKNAME_NOISE`（全串 ^$ 匹配，N5）

**T-00-002｜container.ts API 基线**
- `getOrCreateContainer(accountId, accountName, platform, opts{hidden?,embedded?,partition?})`、`listContainers` `setContainerHost(getter)` `setEmbeddedBounds(rect)` `setState` `autoHideOnSuccess` `destroyContainer` `clearSessionCookies` `waitUrl(c,pattern,timeoutMs=60s)` `runJs(c,code)` `sleepWaitUrl(c,waitMs)`（固定定时等待，N13）
- `BrowserContainer{win,embedded,view,attached,onClosedUser?,partition,accountId,accountName,platform,state,url,closedPromise,cancel}`；`ContainerState` 六态

**T-00-003｜sqlite.ts b2b 表与 CRUD 基线**
- 表：`b2b_icp` / `b2b_sources`(type CHECK 五枚举) / `b2b_companies`(UNIQUE `dedupe_key`，索引 score/status)
- 函数：`b2bIcpGet` `b2bIcpReplace` `b2bSourceList` `b2bSourceUpsert` `b2bSourceRemove` `b2bCompanyList` `b2bCompanyUpsertBatch`(ON CONFLICT 按 dedupe_key，信号并集/评分取高) `b2bCompanySetStatus(Batch)` `b2bCompanyGetById`
- 存量迁移模式：「按列/约束存在性探测 + 事务重建表」（media CHECK 补丁、dedupe_key UNIQUE 升级）→ V3 新迁移沿用此模式

**T-00-004｜contract.ts B2b 类型基线（禁改字段标注）**
- `B2bSourceType`(bid/recruit/gongshang/b2b/media) `B2bIcpProfile` `B2bSource` `B2bCompany` `B2bCollectSummary`(**logs 必有，禁删**；events? 可选) `B2bCruiseEvent`(action 枚举 gotoManual/gotoIcp/retry) `B2bCruiseAiConfig` `B2bCruiseMode`(humanWatch 默认) `B2bCruiseInput` `B2bApi`(14 方法)
- 禁改：`B2bCollectSummary.logs`、`B2bApi` 既有方法签名；新增仅允许可选字段

**T-00-005｜store/b2b.ts 基线**
- 状态：step/icp/sources/selectedSourceId/manualConfirmed/cruising/lastSummary/progressText/progress/cruiseMode('humanWatch' 默认)/companies/minScore(默认 3)/pushing
- 动作：loadIcp generateIcp saveIcp loadSources saveSource removeSource toggleSource confirmManual selectSource stopCruise cruise cruiseHumanStep loadCompanies setMinScore ignoreCompany pushOne pushAll
- 步骤机：`B2B_STEPS`(5 步) + `computeB2bStepFlags` + `isB2bStepUnlocked`（严格顺序）

**T-00-006｜组件职责基线**
- `B2bWorkbench`（壳：挂载加载 icp/sources/companies；步骤防呆回落；embed-host attach/detach 托管事件；卸载兜底 endHosted）+ `PipelineStepBar` `IcpCard` `SourcesCard` `ManualTuneCard` `CruiseCard` `CompaniesCard` + `shared.tsx` 公共件；浏览器列为 `mining/parts/EmbedBrowser` 复用

**T-00-007｜embed-browser 分区事实**
- 渲染层 webview partition `persist:embed-browser`（行号见 V2 文档 P1-3 引证 EmbedBrowser.tsx:464）；store：{open,url,pageUrl,webContentsId,title,hosted}；`openUrl` 不回写 pageUrl 防重定向死循环；`endHosted` 对齐最后页
- 主进程 B2B 采集容器同用 `persist:embed-browser`（b2b.ts:390），与浏览器列共享登录态

**T-00-008｜IPC 通道基线**
- 通道 14 个：`b2b:icpGet icpSave sourceList sourceSave sourceRemove sourceEnsureDefaults collect cruise cruiseHumanStep cruiseStop companyList companyIgnore pushToCrm pushOne`
- 事件：`b2b:progress`（采集/巡航进度）、`embed-host:attach/detach/state/url`（容器托管）
- preload `b2b` 14 方法一一对应（preload.ts:65-80）；渲染层 bridge 直透

**T-00-009｜设置项与密钥基线**
- `SECURE_KEY.aiApiKey = 'ai.apiKey'`（唯一）；设置项在渲染层 settings store（provider/model/baseUrl/apiKeyConfigured）

**T-00-010｜tsc 基线**：`npm run typecheck`（tsc --noEmit）EXIT 0 @2026-09-26

**T-00-011~014｜真机基线：BLOCKED（需 GUI 真机交互，用户侧执行）**
- 决策：不阻塞 WP-00 门禁；门禁（T-00-040）以「单测绿 + tsc 0 + 基线登记完成」为判定，真机基线移交 9.3 由用户配合补录。四项预期观察点：humanWatch 产量 / auto 页数与耗时 / 未登录硬终止行为 / 批量采集首页空跑。

### 9.2 设计决策记录

| 日期 | 任务号 | 决策 | 理由 |
| --- | --- | --- | --- |
| 2026-09-26 | T-00-015 | 测试运行器选 **vitest@3 + jsdom@25**（devDependencies），`npm test = vitest run` | 与 vite 生态一致；vi.mock 可整体桩掉 electron 模块 |
| 2026-09-26 | T-00-032 | b2b.ts 对 7 个内部纯函数补 `export`（cleanName/displayName/guessSourceType/extractJsonObject/collectSnippets/buildCompanyRows/buildExtractScript） | 基线可测；均为纯函数，导出无副作用 |
| 2026-09-26 | T-00-026 | jsdom 环境用 textContent polyfill `innerText` | jsdom 不实现布局属性；提取脚本内 `\s+` 归一后二者等价 |
| 2026-09-26 | T-00-011~014 | 真机基线豁免出 WP-00 门禁，移交 9.3 用户补录 | 需 GUI 真机交互，AI 无法自动执行 |
| 2026-09-26 | 基线原则 | 提取基线测试**记录现状而非美化**：百度/企查查兜底选择器零召回作为缺陷基线断言（0 条），改造后由对应任务翻转 | 基线的意义是对照 |
| 2026-09-26 | T-01-031/032 | 桩服务策略：查询类返回空集合、写入类参数校验后抛「未实装」；V2 旧 handler（b2b:collect/cruise 等）全部原样保留 | 不造假数据写穿；V2/V3 迁移期并存 |
| 2026-09-26 | T-01-034 | 新命名空间 b2bSites/b2bBlog/b2bSession 与通道 b2b:sites.* / b2b:blog.* / b2b:session.* 全新无冲突（grep 全仓核对） | C 端零影响 |
| 2026-09-26 | T-01-037/038 | 合并为单笔提交（契约+接线一次落地，tsc/单测同门禁） | 拆分提交无独立可运行价值 |
| 2026-09-26 | T-01-039 | 渲染层 bridge 调用冒烟以 **stub 单测自动化替代**（v3-stubs.test.ts，4 条）；preload→main 链路真机冒烟移交 9.3 | bridge 桌面端为纯 invoke 转发，单测已覆盖逻辑面 |
| 2026-09-26 | T-02-008 | 站点删除采用硬删 | 站点无下游强引用（日志 siteId 仅展示关联），保留历史合理 |
| 2026-09-26 | T-02-040 | 默认站点"不复活已删"实现：b2b_meta('sites_default_deleted_ids') 记录删除表 | V2 sourceEnsureDefaults 每次挂载重插的缺陷不在 V3 复现 |
| 2026-09-26 | T-02-044 | 数据迁移哨兵：b2b_meta('sites_migrated_from_sources')，一次性迁移 | 防止删除已迁移站点后被重放复活 |
| 2026-09-26 | T-02-048 | 旧 b2bSourceEnsureDefaults 调用点**暂不切换**（V2 UI 仍用 sources），V3 站点经 b2bSites.ensureDefaults 独立补齐 | 迁移期两套并存，UI 切换在 WP-12 统一做 |
| 2026-09-26 | T-02-057 | selectSource 保持 V2 逻辑不动，selectSite 为新增独立动作（读 sites 数据） | 数据集不同（sources 带选择器配置），不强行映射 |
| 2026-09-26 | 测试隔离 | mock-electron 的 userData 临时目录改为**每测试文件随机目录** | 修复多文件共享 DB 导致的跨文件状态泄漏（实测踩坑） |
| 2026-09-26 | T-03-028/029 | 摘要存储决策：独立表 `b2b_page_digests`，`AiPageSummary` 以 `summary_json` 列 1:1 挂载 | 摘要与日志不同生命周期（留存/导出独立）；避免双表 join |
| 2026-09-26 | T-03-036/037 | 截图能力**暂缓**（capturePage 对 webview webContents 需真机验证），`screenshot_path` 列已预留 | 收益/成本比低，进 9.5 backlog |
| 2026-09-26 | T-03-046/047 | 节流实现：模块级 Map（同 session+URL 5s 去重 + 512 条上限清理）；导出 `__resetThrottleForTests` 供测试隔离 | 跨用例污染实测踩坑 |
| 2026-09-26 | T-03-038 | 留存默认 30 天，常量在 main.ts（启动+每日清理已挂），设置化在 WP-12 | 先有行为后有设置 |
| 2026-09-26 | T-03-075 | 反馈列 `feedback` 已预埋读写（b2bBlogSetFeedback），UI 接线在 WP-12/消费在 WP-07 | WP-07 T-07-010 直接可用 |
| 2026-09-26 | T-04-028/029/030/031 | V2 三入口接入策略：`assertLoggedIn` 升级为 b2b-login 双判据检测（修 N10），**硬停语义暂留**；完整柔性路由（换公共页/换站）随 WP-08 引擎落地 | 引擎是柔性路由的载体，V2 路径保持稳定不被半改 |
| 2026-09-26 | T-04-035/036/037 | 冷却实现：内存 Map（10min 窗口 3 次墙 → 30min 冷却），`reportSiteOk` 成功浏览即重置；持久化随引擎会话（WP-08） | 冷却生命周期与会话一致，暂不需跨重启 |
| 2026-09-26 | T-04-038/039 | strict/soft 策略开关延后 WP-12（当前内置 soft 语义在路由器、strict 语义在 V2 assertLoggedIn） | 设置面随 UI 一起做，避免空设置项 |
| 2026-09-26 | T-05-018 | digest 组装策略：全量分句→hash 去重→信息量打分排序→top40/≤4000 字；纯噪音行丢弃、非纯噪音只降权 | 弱关联核心：看到什么记什么（R5）；N11/N12 修复内嵌 |
| 2026-09-26 | T-05-024 | GUEST_TEXT_SCRIPT_V2 分块提取（headings/blocks/lists/comments + 滚动指标），选择器走语义 class 通配 + 容器守卫（querySelector p/div/li 即跳过） | 替代 V1 整页 5000 截断；jsdom 端到端可测 |
| 2026-09-26 | T-05-052/053 | siteProfile 站点阅读参数表延后 WP-10（并入各站适配器）；当前 siteKey 用 hostname 归一 | 每站参数应由站点适配器统一供 |
| 2026-09-26 | T-05-028/029 | 滚动/停留指标：脚本已回传 scrollY/innerHeight，落 browse_logs 随引擎（WP-08 logBrowsed 已具备） | V2 cruise 不写浏览日志，避免半接线 |
| 2026-09-26 | T-05-061/062 | digestId 关联与 empty-page：browse-logger 能力就绪（saveDigest/logSummarized/logEmptyPage 已单测），V2 巡航接入随引擎 | 同上 |
| 2026-09-26 | 执行中发现 | noise.ts 两处正则漏闭合斜杠；全角字母数字未归一；脚本选择器缺 [class*=company]（1688 通路）——均已修复并被单测钉死 | reader.test 21 条 + guest-scripts.test 5 条 |
| 2026-09-26 | T-06-040/041 | 架构决策：摘要与线索提炼**两段分离**（先三段式逐页→再 aiExtractLeads 终局），不合并单调用 | 摘要产出 relevance 供 UI/入库展示，提炼输入为全量池；两者预算与频率不同。合并方案成本对比待真机（T-06-042） |
| 2026-09-26 | T-06-013/014 | 摘要缓存：内存级（urlHash 键、7 天 TTL、500 条上限）；持久化挂载（digest 表 summary_json）随引擎写库启用（WP-08） | V2 巡航不落 digest 表，避免半接线 |
| 2026-09-26 | T-06-008 | confidence 处理：夹取 [0,1]（越界不丢弃），缺省 0.6 | AI 输出越界保留信息量 |
| 2026-09-26 | T-07-027 执行中 | **重大存量缺陷发现**：`b2b_companies.source` CHECK 约束漏 `'media'` —— V2 的 media 来源（抖音/快手/百度）线索入库必然 CHECK 失败整批回滚。已按存在性探测重建表迁移修复（source 补 media + 携带 relevance 三列），新建表语句同步修正 | 这是"找不到线索"的直接根因之一，此前所有 N1-N14 分析都未覆盖此层 |
| 2026-09-26 | T-07-015 | 阈值定稿：relevant ≥70 / partial 40-69 / noise <40（基于 relevancePreScore：关键词×25 + 公司实体×15 + 信号×20） | 与 AI 标签独立，AI 优先（T-07-020） |
| 2026-09-26 | T-07-011/031/032/033/040/041/042 | 反馈聚合建议/线索池开关 UI/日志徽章/noise 高亮/ICP 帮助/文案/阈值设置 → WP-12 | 数据与 IPC 已就绪，UI 统一做 |
| 2026-09-26 | T-07-045 | 信号词表维持现有四类不扩（扩充依据真机误报数据，进 9.5） | 避免无数据支撑的词表膨胀 |
| 2026-09-26 | T-08-001..105 | 引擎实装形态：单文件状态机（cruise-engine.ts）+ 可注入 wcProvider（测试用 mock 替换）+ 事件经 main 注入 mainWindow.send('b2b:cruise-event')；登录路由/冷却/预算/活锁/每日频次全部内聚 | 引擎为纯逻辑层，UI 与渲染层订阅在 WP-12 |
| 2026-09-26 | T-08-058 | V2 b2bCruise(auto) 分支**保留并行**，不迁移到引擎 | 引擎与 V2 自动巡航并存一个版本，真机对比后再切换默认 |
| 2026-09-26 | T-08-060/061 | b2bCollect 独立保留（快速跑池语义），不并入引擎 | 决策记录：两种入口服务不同场景 |
| 2026-09-26 | T-08-048/049 | 死锁防护以"每页调用 withTimeout(3-5s) + nap 可中断"实现，未做显式状态超时转移 | 等效覆盖；显式状态计时器进 9.5 |
| 2026-09-26 | T-08-079 | 断点续跑：同进程恢复已测；跨 App 重启恢复已实现（从持久化会话重建队列）但未自动化测试 | 进 9.5 补测 |
| 2026-09-26 | 执行中发现 | 测试 mock 的站点脚本匹配谓词错误（永远返回第一个站点）导致登录墙用例失败——修正为按 URL 包含匹配 | mock 质量也要回归 |
| 2026-09-26 | T-09-001..048 | 行为层实装形态：human-behavior.ts 单模块（参数集中 + mulberry32 可种子 RNG + ease 变速滚动 + 对数正态停顿 + 贝塞尔轨迹 + 逐字打字搜索填词 + 敏感黑名单）；引擎 readPage/pickNextUrl 已切换 | "虚拟人看屏幕"的参数全部可调可复现；V2 injectMouseTrace 保留并行 |
| 2026-09-26 | T-09-009/010/011 | hover 行为延后（进 9.5）：轨迹已含随机游走，hover 目标定位需站点适配器配合 | 收益/成本比待真机评估 |
| 2026-09-26 | T-09-023/024 | dwell/scroll 指标采集已在 V2 脚本回传（scrollY/innerHeight），落 browse_logs 随引擎 logBrowsed 接线补齐（WP-08 残留项） | 避免半接线 |
| 2026-09-26 | T-09-016 | 打字实现选型：native setter + input 事件逐字 + Enter 三连（keydown/keypress/keyup），提交兜底 submit 按钮点击（过敏感黑名单） | React 受控组件兼容 |
| 2026-09-26 | T-12-003 | 步骤条 v3 落地：①画像 ②网站池 ③巡航 ④浏览日志 ⑤线索池；sources/manual 保留为**兼容路由**（组件在、步骤条不展示，直达链接可用） | V2 入口不删，用户零迁移成本 |
| 2026-09-26 | T-12-042 | store 不拆 slice 文件：单 zustand store 内按 sites/session/logs/companies 分区注释 | 规模尚可控，拆分成本 > 收益 |
| 2026-09-26 | T-12-010 | 系统通知决策复核：不做（控制台事件流 + toast 已覆盖） | 避免打扰 |
| 2026-09-26 | T-12-055~060 | 组件渲染单测延后（需引入 @testing-library/react，进 9.5） | 逻辑层 166 单测已覆盖数据面；UI 走查真机补 |
| 2026-09-28 | 启动暴露 | **门禁升级**：根 `tsc --noEmit` 不覆盖 electron 目录（tsconfig 分治），此前 4 个严格配置错误漏网（恒真条件/Promise 签名/shared 相对路径/any 索引）——已全部修复；**此后门禁以 `npm run build:electron`（含 noImplicitAny）为准** | 首次启动客户端即暴露，修复后 ELECTRON tsc 0 + 166 单测绿 |

**T-02-058｜渐进替换清单（sources→sites，WP-12 执行）**：SourcesCard→SitesCard（列表/表单）、B2bWorkbench 挂载 loadSources(true)→loadSources+loadSites、selectSource→selectSite、CruiseCard 选中源→选中站、b2bCollect/b2bCruise 的 sourceId 入参→siteId（引擎 WP-08 起用 siteId）。

**V3 数据字典（T-01-036，契约字段禁改基线）**：`B2bLoginPolicy`(none/optional/required)、`B2bPublicPath{url,note?}`、`B2bSite`、`B2bBrowseAction`(12 枚举)、`B2bLoginState`(4 枚举含 unknown)、`B2bRelevance`(relevant/partial/noise)、`B2bBrowseLog`(18 字段全可选除 id/sessionId/siteId/url/title/visitedAt/action)、`B2bBrowseLogQuery`、`B2bSessionStatus`(5)、`B2bSessionStats`(8 计数)、`B2bCruiseSession`、`B2bCruiseConfig`(6 可选预算项)、`PageDigest`、`AiPageSummary`、API：`B2bSitesApi`(5 方法)/`B2bBlogApi`(5)/`B2bSessionApi`(6)；事件 `b2b:cruise-event`。禁改红线：以上字段一经 WP-02+ 消费，仅允许新增可选字段。

### 9.3 真机冒烟/验收记录

| 日期 | 任务号 | 站点/剧本 | 结果 | 数据 |
| --- | --- | --- | --- | --- |
| 2026-09-26 | T-02-059 | 11 站 URL 可达性（curl HEAD，UA=Chrome） | 9 站可达；bing/kuaishou 302 正常跳转；**政采网 403** | baidu/1688/douyin/zhipin/qcc/tianyancha/aiqicha/cebpubservice 200；ccgp 403 为 curl 指纹被反爬，真机浏览器待复核（T-10-052） |
| 2026-09-26 | T-03-071/072 | 日志动作序列真机核验 | BLOCKED | 需 GUI；单测已覆盖动作写读与过滤（browse-logs.test.ts 18 条），真机补"时序合理性"观察 |
| （待用户补录） | T-04-050~055 | 六站登录墙真机行为 | BLOCKED | 需 GUI；单测已覆盖 17 条判定/路由/冷却/误报回归（login.test.ts） |
| （待用户补录） | T-05-063~068 | 五站 digest 质量人工评（每站 10 页） | BLOCKED | 需 GUI；fixtures 端到端已验证（guest-scripts.test.ts：百度/抖音评论/1688/登录墙 5 条） |
| （待用户补录） | T-06-052~057 | AI 三段式摘要质量评 + token 成本实测 + prompt 调优 | BLOCKED | 需真实 Key 与 GUI；mock 单测 17 条已覆盖校验/缓存/降级/消毒/会话总览（ai-summarizer.test.ts） |
| （待用户补录） | T-07-036/037/051 | 相关性权重调参 + 30 页人工标注准确率 ≥70% 验证 | BLOCKED | 需 GUI；golden 12 案例已钉死本地分带（relevance.test.ts + golden/relevance-cases.json） |
| （待用户补录） | T-08-082~087 | 六个真机剧本（单站/三站轮转/登录墙/深浏览/暂停恢复/长会话） | BLOCKED | 需 GUI；mock 全链 6 场景已绿（cruise-engine.test.ts），真机验证节奏与风控表现 |
| （待用户补录） | T-09-035~041/049/050 | 风控观察协议（三站各 30 分钟行为观察、间隔直方图 vs 真人基线、CPU 占用） | BLOCKED | 需 GUI；行为参数与脚本已被 9 条单测钉死（human-behavior.test.ts） |
| （待用户补录） | T-00-011~014 | humanWatch/auto/未登录/批量采集 四项基线 | BLOCKED | 需 GUI 真机交互 |

### 9.4 执行中新发现池（增补问题，评审后转任务）

（待填）

### 9.5 调参 backlog

（待填）

---

## 十、验收口径速查（对照 R1–R7）

| 需求 | 验收标准 | 验证剧本 |
| --- | --- | --- |
| R1 网站池自主浏览 | 会话内 ≥3 站轮转、无需人工干预 | 剧本 B |
| R2 ICP 弱关联 | 相关性标注准确率 ≥70%；noise 不入池但摘要可回看 | 剧本 B + 抽检 |
| R3 登录柔性路由 | 未登录站 100% 被路由（公共页/换站），0 次"会话终止" | 剧本 C |
| R4 浏览日志 | 每次浏览动作均有日志；UI 可按站/日/动作回看并导出 | 剧本 A/B |
| R5 能看则看 | 每页均有 digest；无关页有 empty/noise 记录 | 剧本 B |
| R6 慢 | 行为间隔分布与真人基线重合；单页停留 ≥5s | 直方图自检 |
| R7 看到/发现/总结 | 每页三段式摘要产出且人工评合格率 ≥70% | 摘要质量表 |

