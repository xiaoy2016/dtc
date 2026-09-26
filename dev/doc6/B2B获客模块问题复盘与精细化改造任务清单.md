# B2B 获客模块问题复盘与精细化改造任务清单

> ⚠️ **状态标注（2026-09-26 晚补记）**：本文的改造计划已被 V3 千条清单
> 《B2B获客V3-自主浏览引擎方向与千条任务清单.md》**吸收/重排**（逐 WP 映射见该文档 1.5 节），
> 本文勾选规则：
> - `[x]` 已完成（含"在 V3 中以新任务号完成"的，行尾注明 V3 任务号）；
> - `[~]` 已被 V3 整体取代（对应 V3 WP 尚未执行到）；
> - `[ ]` 仍待执行（V2 路径上的独立修复，不需要等引擎）；
> - `[!]` 真机/决策阻塞。
> 已执行进度见 V3 文档 9.1~9.3（WP-00~04，单测 84 绿）。
>
> 日期：2026-09-26
> 前置文档：`dev/doc6/B2B获客模块优化方案.md`（2026-09-25 方案已全部落地：mediaSoftFilter、assertLoggedIn、AI_DIGEST_MAX、拟人滚动、评论展开、humanNavigate、鼠标轨迹、人盯盘模式）
> 本文定位：上一轮改造后真机表现仍是「找不到线索、浏览器操控限制多」。本文是对**当前代码**（2026-09-26 快照）的二次复盘，给出新暴露/残留问题的根因分析、改造方案，以及**原子级任务拆分清单**（约 240 项，禁止合并跳步）。
> 行号以 2026-09-26 的 `electron/services/b2b.ts`（1339 行版）为准。

---

## 一、核心结论

上一轮改造解决了「行为像爬虫」「未登录盲跑」「摘要池不一致」三类问题，但**没有解决「线索产量」的四个结构性断点**：

1. **批量采集根本不用关键词**——`b2bCollect` 只加载各数据源首页提取，首页无内容，必然 0 条；
2. **AI 整理被"空摘要池"静默跳过**——`collectSnippets` 的入池条件太苛刻，池为 0 时 AI 一次都不跑，所谓"AI 驱动"实际没执行；
3. **搜索兜底形同虚设**——整站巡航只用第 1 个关键词、只兜底 1 次；
4. **SPA 导航每次卡死 25 秒**——`humanNavigate` 只等 `did-navigate`，抖音/快手 pushState 导航永远等满超时，12 分钟预算大半空转。

另有一批质量问题（media 选择器噪音、AI 输出截断、类型误判、去重跨类型失效等）在本文第三节逐条列出。

---

## 二、问题清单（N1–N14，附代码证据）

### 2.1 结构性断点（必然导致"找不到线索"）

#### N1. 批量采集与 ICP 关键词完全脱节

`DEFAULT_SOURCES`（`b2b.ts:80-89`）里抖音/快手/百度/1688/BOSS/企查查的 URL 全是**首页**；`b2bCollect`（`b2b.ts:398-436`）对每个源只做「loadURL → sleepWaitUrl(6s) → 提取」，**全函数没有任何把 `icp.keywords` 拼进搜索 URL 或注入搜索框的逻辑**。

- 百度首页：DOM 只有一个搜索框，`buildExtractScript` 提取 0 条；
- 抖音首页：推荐流/登录墙，提取内容与 ICP 无关；
- 1688 首页：类目 feed，与 ICP 无关。

结论：`b2bCollect` 这条"②采集数据"主路径对新用户是纯空跑。

#### N2. 摘要池为空 → AI 终局整理被静默跳过

`collectSnippets`（`b2b.ts:700-722`）入池条件：

- 行长 `8–160` 字；
- 命中 ICP 关键词 **或** `COMPANY_LIKE`（公司|集团|厂…）。

搜索结果页的标题是**客户行业词**，很少包含我们自己产品的关键词；抖音/百度的 `body.innerText` 前 5000 字（`GUEST_TEXT_SCRIPT`，`b2b.ts:572-573`）大量是 UI 文案。结果是摘要池经常为 0，而 AI 调用有前置门槛：

- 人盯盘：`if (aiCfg && pool.size > 0)`（`b2b.ts:909`）；
- 自动巡航：`if (aiCfg && snippetPool.size > 0 && !cruiseAbort)`（`b2b.ts:1184`）。

池空 → AI 零调用 → 线索 0。UI 上只有一行 log（`b2b.ts:1215`），用户无从感知"AI 根本没跑"。

#### N3. 站内搜索兜底只用一次、只用一个词

`b2b.ts:1150-1161`：`searchFallbackUsed` 全程只允许触发一次；`const kw = keywords[0]` 只取 ICP 第一个关键词。ICP 有 8–15 个关键词，整站巡航基本只搜一个词；且只有 douyin/kuaishou/baidu 三家构造规则，其他 media 站点直接放弃。

#### N4. humanNavigate 在 SPA 上每次卡死 25 秒

`b2b.ts:514-519` 点击 `<a>` 后只监听 `did-navigate`。抖音/快手是 SPA，`a.click()` 走 `history.pushState`，只触发 `did-navigate-in-page`，**永远不会触发 `did-navigate`** → 每页导航都等满 25s。`maxPages≤10`、deadline 12 分钟，实际只能巡航 2–3 页，其余时间在空等。

### 2.2 质量与健壮性问题

#### N5. media 兜底选择器是噪音放大器

`FALLBACK_LIST_SELECTOR.media = 'a[class] div, [class*="item"], [class*="card"], li'`（`b2b.ts:163`）命中几乎所有布局容器；`title = (titleEl || el).innerText`（`b2b.ts:183`）把整块 UI 文本（最多 200 字符）当标题。而 `NICKNAME_NOISE`（`b2b.ts:314`）是 `^...$` 全串精确匹配，对"200 字碎片"毫无过滤力。唯一把关在 AI 的 `isCompany`，但 AI 又因 N2 没跑 → 垃圾条目直接入库，或全被去重后表现为"0 新建"。

#### N6. AI 输出 maxTokens=2000 有截断风险

`aiChatJson`（`b2b.ts:633-655`）`maxTokens: 2000`。摘要池上限 80 条，AI 若返回 20+ 条线索的长 JSON，会被截断 → `extractJsonObject` 解析失败 → 返回 null → 整轮 AI 结果作废，报「AI 整理失败」。且 `catch` 静默吞错（`b2b.ts:652-654`），失败原因（网络/超时/限流/截断）不落日志，无法排障。

#### N7. guessSourceType 类型误判

`b2b.ts:457-463`：1688 命中不了任何规则 → 猜成 `media`，用 media 垃圾选择器提取；百度以外的搜索引擎同理。类型错了，兜底选择器、软筛策略、信号基线（`SOURCE_BASE_SIGNAL`）全错。

#### N8. dedupeKey 带源类型，跨通道重复入库

`b2b.ts:349`：`dedupeKey = ${dedupe}::${src.type}`。同一企业在「批量采集」（media）和「巡航」（gongshang）两条通道各入一次库，线索池出现重复行。SQLite upsert 按 `dedupe_key` 冲突（`sqlite.ts:2538`），跨类型不会合并。

#### N9. findGuestWebContents URL 精确匹配兜底脆弱

`b2b.ts:476-480`：兜底匹配 `wc.getURL() === url` 全等。渲染层传的 `pageUrl` 是 did-navigate 快照，巡航/人工浏览中 SPA URL 一变兜底即失效。webContentsId 正常时无碍，但 webview 重挂（托管态切换）后 id 可能变化，此时只能靠全等匹配 → 「找不到人工确认的页面」误报。

#### N10. assertLoggedIn 文本探测范围太小

`b2b.ts:541-544`：只扫 `body.innerText` 前 2000 字符。抖音/快手登录弹窗文案常在页面中后部，或以浮层 DOM 存在而 innerText 位置靠后 → 漏判。未登录时巡航继续盲跑很久才以 0 条收场。

#### N11. collectSnippets 行长下限 8 丢短公司名

`b2b.ts:709`：`s.length >= 8`。「XX 机械厂」「某某零售部」等 6–7 字真实企业名整行被丢，进一步压低摘要池产量（与 N2 叠加）。

#### N12. 摘要池 key 用前 60 字符，长句碰撞

`b2b.ts:716`：`const key = line.slice(0, 60)`。同页大量行共享前 60 字（如相同前缀的列表条目）会被误判重复，池产量进一步下降。

#### N13. sleepWaitUrl 固定睡 6 秒，与页面实际就绪无关

`container.ts:395-400`：`sleepWaitUrl` 就是定时 6s 后返回当前 URL。慢站点 6s 没渲染完 → 提取 0 条；快站点白等。批量采集每个源都吃这个固定成本（8 源 ≥ 48s 起步）。

#### N14. 批量采集与巡航的产出没有"每源诊断"

`summary.sources` 只有 `{name, count, error}`，没有"为什么 0 条"的结构化原因（未登录 / 无搜索词命中 / 选择器失配 / 页面是首页），用户只能猜。

---

## 三、改造方案总览

### 3.1 方案主线

| # | 方案 | 对应问题 | 影响面 |
| --- | --- | --- | --- |
| S1 | **批量采集搜索化**：每源用 ICP 关键词构造站内搜索 URL（按源模板），替换"首页提取"；搜索词轮换 + 结果翻页可选 | N1 | `b2b.ts` b2bCollect、新模块 `b2b-search-urls.ts` |
| S2 | **摘要池增产三通道**：正文行 + 链接锚文本 + 标题/h1-h3 入池；行长下限分级；key 改全文 hash；池空时降级"低质摘要"模式保证 AI 必跑 | N2/N11/N12 | `b2b.ts` collectSnippets、GUEST_LINKS_SCRIPT |
| S3 | **搜索兜底多词多轮**：`searchFallbackUsed` 改为按关键词轮换预算（如每源 ≤3 个词）；构造规则表化（含 1688 等更多站点） | N3 | `b2b.ts` b2bCruise 选页段 |
| S4 | **SPA 导航等待修复**：`did-navigate` + `did-navigate-in-page` + URL 轮询三通道判定；超时从 25s 降到 8–12s | N4 | `b2b.ts` humanNavigate |
| S5 | **AI 调用健壮化**：maxTokens 4000、解析失败降级重试（分批摘要）、失败原因落 events | N6 | `b2b.ts` aiChatJson/aiExtractLeads |
| S6 | **media 提取降噪**：兜底选择器改为"结构化候选 + 打分"脚本；NICKNAME_NOISE 改为包含式匹配 + 长度截断策略（取首个块级文本） | N5 | `b2b.ts` buildExtractScript/buildCompanyRows |
| S7 | **类型识别修正**：guessSourceType 补 1688/搜索引擎规则；dedupeKey 增加跨类型归一通道（保留旧 key 兼容） | N7/N8 | `b2b.ts`、`sqlite.ts` |
| S8 | **webview 定位与登录态增强**：URL 兜底改 origin+路径前缀匹配；assertLoggedIn 全文扫描 + 分域关键词表 | N9/N10 | `b2b.ts` |
| S9 | **就绪等待条件化**：sleepWaitUrl 支持"等待选择器出现或超时"两态 | N13 | `container.ts` |
| S10 | **自动搜索注入**（浏览器操控能力扩展）：巡航兜底/人工调整可选"把关键词填进搜索框 + 模拟回车"，人类路径搜索 | N1/N3 补充 | `b2b.ts` 新脚本常量 |
| S11 | **每源诊断事件**：summary.sources 增加 reason 字段，UI 渲染结构化失败原因 | N14 | contract、b2b.ts、CruiseCard |
| S12 | **采集进度逐源逐词**：批量采集进度事件细化到"第 i 源 · 关键词 j" | N1 配套 | b2b.ts、store |

### 3.2 红线（继承上一轮，全部继续有效）

1. 不做无头爬虫，全程前台可见；
2. 不做登录自动化、不绕验证码，检测到即停；
3. 不点赞、不关注、不评论、不进私信；只滚动、展开评论、点 `<a>`、填搜索框；
4. 节奏永远慢于真人下限；
5. 风控优先级高于产出。

---

## 四、执行规则（"不要图快"落到流程上）

1. **一任务一验收**：每个任务有明确的"完成判定"，做完自查，禁止跳过；
2. **每任务 ≤ 1 个文件为主**，跨文件任务在描述里标明涉及文件并拆步骤；
3. **每 5–10 个任务一次 `npx tsc --noEmit` + 提交**，提交信息带任务号段（如 `T-01-01..T-01-06`）；
4. **每个 WP 结束做一次真机冒烟**（指定验证站点与预期，写回 8.3 节执行记录）；
5. **禁止顺手改**：清单外发现的问题记入 8.4 节"执行中新发现"，走增补流程，不直接动手；
6. 任务状态用 `[ ]` / `[x]` 标记，执行人实时勾选。

---

## 五、任务分解总览（12 个工作包）

| WP | 名称 | 对应方案/问题 | 任务数 | 依赖 |
| --- | --- | --- | --- | --- |
| WP-00 | 基线防护与测试脚手架 | 全部 | 14 | 无 |
| WP-01 | 批量采集搜索化 | S1/N1 | 34 | WP-00 |
| WP-02 | SPA 导航等待修复 | S4/N4 | 16 | WP-00 |
| WP-03 | 摘要池增产与 AI 触发链修复 | S2/N2/N11/N12 | 30 | WP-00 |
| WP-04 | 巡航搜索兜底多词多轮 | S3/N3 | 16 | WP-00, WP-01(复用 URL 表) |
| WP-05 | AI 调用健壮化 | S5/N6 | 16 | WP-03 |
| WP-06 | media 提取降噪 | S6/N5 | 26 | WP-00 |
| WP-07 | 类型识别与去重修正 | S7/N7/N8 | 18 | WP-00 |
| WP-08 | webview 定位与登录态增强 | S8/N9/N10 | 18 | WP-00 |
| WP-09 | 自动搜索注入 | S10 | 26 | WP-01, WP-04 |
| WP-10 | 就绪等待条件化 + 诊断事件 + 进度细化 | S9/S11/S12/N13/N14 | 20 | WP-01 |
| WP-11 | 集成验收与回归 | 全部 | 16 | 全部 |

合计 **250 项原子任务**。

---

## 六、精细化任务清单

> 每条格式：`ID｜任务｜涉及文件｜完成判定`。`[ ]` 为待办。

### WP-00 基线防护与测试脚手架（14 项）

- [ ] `T-00-01｜通读 electron/services/b2b.ts 全文并登记当前导出函数签名清单｜b2b.ts｜产出函数签名基线表（函数名/参数/返回值），存本文 8.1 节`
- [ ] `T-00-02｜通读 electron/services/publish/browser/container.ts 并登记容器 API 基线｜container.ts｜getOrCreateContainer/runJs/sleepWaitUrl/waitUrl 签名入表`
- [ ] `T-00-03｜登记 contract.ts 中 B2b 相关类型基线（B2bCollectSummary/B2bCruiseInput/B2bCompany 等）｜contract.ts｜类型字段清单入表，标注哪些字段是"新任务禁改"（向后兼容红线）`
- [ ] `T-00-04｜记录当前 tsc --noEmit 基线（应为 0 错误）｜-｜命令输出存执行记录，EXIT 0`
- [ ] `T-00-05｜为 buildCompanyRows 写单测：bid/recruit/gongshang/b2b/media 五类源的清洗·信号·评分快照用例｜test/ 新增 b2b-pipeline.test.ts｜五类用例各 ≥3 条，断言 dedupeKey/signals/score`
- [ ] `T-00-06｜为 cleanName/displayName 写单测：公告词/括注/后缀/空白边界用例｜同上｜覆盖 "（中标）""XX采购有限公司""XX 集团股份公司" 等 ≥10 组`
- [ ] `T-00-07｜为 collectSnippets 写单测：当前行为基线（含 N11/N12 缺陷的复现用例）｜同上｜用例命中当前实现的真实行为，作为改造前后对照`
- [ ] `T-00-08｜为 extractJsonObject 写单测：围栏/前后缀/截断 JSON 用例｜同上｜截断 JSON 当前应返回 null（N6 基线）`
- [ ] `T-00-09｜为 guessSourceType 写单测：现有 4 类 + 1688/百度/搜狗等误判复现用例｜同上｜N7 缺陷复现`
- [ ] `T-00-10｜为 buildExtractScript 写注入脚本静态校验测试（语法可 eval、选择器透传正确）｜同上｜5 类源脚本均可 new Function 编译通过`
- [ ] `T-00-11｜搭真机冒烟清单模板：抖音(登录)/快手(登录)/百度/1688/政采网 五站点 × humanWatch/auto 两模式｜本文 8.3｜清单落表，含预期指标列`
- [ ] `T-00-12｜在 test/ 目录建立 b2b fixtures：抖音搜索页/百度结果页/1688 列表页的脱敏 HTML 片段各 1 份｜test/fixtures/｜3 份 HTML，含列表结构与噪音容器`
- [ ] `T-00-13｜fixtures 配套：用 jsdom（或等价）跑 buildExtractScript 的提取单测｜test/｜media 兜底选择器在真实结构上的召回/噪音基线数据`
- [ ] `T-00-14｜WP-00 收尾：全量单测跑绿 + tsc 0 错误 + 提交｜-｜git log 一条，CI/本地均绿`

### WP-01 批量采集搜索化（S1/N1，34 项）

**A. 搜索 URL 模板层（新文件 `electron/services/b2b-search-urls.ts`）**

- [ ] `T-01-01｜新建 b2b-search-urls.ts 并定义 SearchUrlTemplate 接口（test(url)->bool, build(kw, page)->string, needsLogin: bool）｜b2b-search-urls.ts｜接口编译通过并导出`
- [ ] `T-01-02｜实现百度模板：https://www.baidu.com/s?wd=<kw>&pn=<page*10>｜同上｜build('机械',0) 输出合法 URL，单测覆盖`
- [ ] `T-01-03｜实现抖音模板：https://www.douyin.com/search/<kw>?type=video｜同上｜encodeURIComponent 处理，单测覆盖`
- [ ] `T-01-04｜实现快手模板：https://www.kuaishou.com/search/<kw>｜同上｜单测覆盖`
- [ ] `T-01-05｜实现 1688 模板：https://s.1688.com/selloffer/offer_search.htm?keywords=<kw>（注意跨子域 s.1688.com）｜同上｜单测覆盖并标注跨子域事实`
- [ ] `T-01-06｜实现政采网模板（调研 search.ccgp.gov.cn/bxsearch GET 参数后定稿）｜同上｜单测覆盖；若确认仅 POST 则标注 needsPost 并降级为"首页+提示用户手动搜索"`
- [ ] `T-01-07｜实现 BOSS 直聘模板：https://www.zhipin.com/web/geek/job?query=<kw>（标注需登录）｜同上｜单测覆盖`
- [ ] `T-01-08｜实现企查查模板：https://www.qcc.com/web/search?key=<kw>（标注需登录）｜同上｜单测覆盖`
- [ ] `T-01-09｜实现招标投标公共服务平台模板（调研 bulletin.cebpubservice.com 站内搜索 URL 格式）｜同上｜单测或标注不可搜索`
- [ ] `T-01-10｜模板注册表 SEARCH_TEMPLATES: Record<host pattern, SearchUrlTemplate>，matchByUrl() 按 eTLD+1 匹配｜同上｜对 8 个默认源 URL 各返回正确模板`
- [ ] `T-01-11｜未匹配模板的回退策略函数 fallbackTemplate(src)：返回 null 并带原因｜同上｜单测：未知域名返回 null+reason`
- [ ] `T-01-12｜b2b-search-urls.ts 全量单测：每模板 ≥3 用例（中文词/特殊字符/多页）｜test/｜EXIT 0`

**B. b2bCollect 改造**

- [ ] `T-01-13｜b2bCollect 增加关键词预算逻辑：每源取 keywords 前 N 个（N 默认 2，常量 KEYWORDS_PER_SOURCE）｜b2b.ts｜常量定义 + 引用编译通过`
- [ ] `T-01-14｜b2bCollect 循环重构：源内层循环改为 关键词循环（首页仅作无模板时的兜底）｜b2b.ts｜结构改完，旧路径保留为 else 分支`
- [ ] `T-01-15｜每个关键词页导航用 loadUrlWithTimeout + assertLoggedIn（复用现有函数，srcType 从源取）｜b2b.ts｜登录失败时该源早退并写诊断（依赖 WP-08 完成后接入，先留 TODO 标记）`
- [ ] `T-01-16｜提取结果按关键词分桶统计：rawByKeyword: Map<kw, RawEntry[]>｜b2b.ts｜summary 可区分每词产量`
- [ ] `T-01-17｜buildCompanyRows 调用改为分桶入库（每桶一次 upsert）或合并后入库——二选一并在代码注释说明取舍｜b2b.ts｜决策注释 + 行为单测不变（T-00-05 仍绿）`
- [ ] `T-01-18｜needsLogin 模板在未登录时的处理：跳过并写 reason='未登录'（调 assertLoggedIn 预检）｜b2b.ts｜未登录源 0 次无效导航`
- [ ] `T-01-19｜搜索页提取选择器：为 baidu/douyin/kuaishou 三站搜索结果页各写专用 listSelector 常量，优先于类型兜底｜b2b.ts 或模板接口扩展｜fixtures 单测：百度结果页提取 ≥5 条且标题为结果标题`
- [ ] `T-01-20｜1688/政采/BOSS/qcc 搜索结果选择器：能调研出的写常量，调研不出的保留类型兜底并在模板上标注 selectorCalibrated: false｜同上｜每源有明确 calibrated 标记`
- [ ] `T-01-21｜关键词页之间插入拟人停顿 sleep(2500+random*2500)｜b2b.ts｜停顿区间常量化并单测边界`
- [ ] `T-01-22｜每源完成后 summary.logs 写「源名：搜索词[w1,w2] → 提取 X 条 → 有效 Y → 新建 Z」｜b2b.ts｜日志格式与现有解析（store 的【登录态】前缀检测）兼容`
- [ ] `T-01-23｜首页兜底分支保留原行为（无模板域名）｜b2b.ts｜T-00-05/13 单测仍绿`
- [ ] `T-01-24｜collecting 锁与进度事件：progress 增加 keyword 字段（可选，向后兼容）｜b2b.ts + contract.ts｜contract 仅增可选字段`
- [ ] `T-01-25｜store 进度文案适配 keyword 字段（无则不显示）｜src/store/b2b.ts｜旧事件无 keyword 时文案不变`
- [ ] `T-01-26｜IcpCard/SourcesCard 若展示"采集说明"文案，更新为"按关键词搜索采集"｜src/components/b2b/｜文案更新且无过时表述`
- [ ] `T-01-27｜真机冒烟：百度源 + 测试 ICP，批量采集应产出搜索结果条目｜真机｜summary.created ≥ 5，记录 8.3 节`
- [ ] `T-01-28｜真机冒烟：抖音源（已登录）搜索词采集｜真机｜提取 ≥ 1 或触发登录早退（合理行为），记录结果`
- [ ] `T-01-29｜真机冒烟：1688 源（未登录可搜）验证 s.1688.com 跨子域加载无拦截｜真机｜记录是否被风控/重定向`
- [ ] `T-01-30｜性能核对：8 源 × 2 词总耗时 ≤ 5 分钟（含停顿）｜真机｜超时则调 KEYWORDS_PER_SOURCE/停顿参数并记录`
- [ ] `T-01-31｜回归：T-00-05..T-00-13 全部单测仍绿｜test/｜EXIT 0`
- [ ] `T-01-32｜tsc --noEmit 0 错误 + 提交（T-01-01..T-01-26）｜-｜git log`
- [ ] `T-01-33｜真机冒烟结果回写 8.3 节｜本文｜3 条记录`
- [ ] `T-01-34｜WP-01 复盘：模板命中/回退统计，未校准源列入 8.4 待办｜本文｜清单更新`

### WP-02 SPA 导航等待修复（S4/N4，16 项）

- [ ] `T-02-01｜新建 waitForNavigation(wc, opts)：Promise，返回 'full'|'in-page'|'timeout' 三态｜b2b.ts（或 b2b-nav.ts）｜接口编译通过`
- [ ] `T-02-02｜实现通道①：did-navigate 事件 resolve（完整导航）｜同上｜单测（伪造 EventEmitter）覆盖`
- [ ] `T-02-03｜实现通道②：did-navigate-in-page 事件 resolve（SPA pushState）｜同上｜单测覆盖`
- [ ] `T-02-04｜实现通道③：URL 轮询兜底（每 300ms 比对 getURL，间隔轮询容忍事件丢失）｜同上｜单测覆盖`
- [ ] `T-02-05｜超时参数化：默认 10s（从 25s 降），opts.timeoutMs 可覆盖｜同上｜默认值常量 + 单测`
- [ ] `T-02-06｜区分"点击后无任何导航"与"在等导航"：resolve 值带 which 通道信息供日志｜同上｜单测断言返回值`
- [ ] `T-02-07｜humanNavigate 改用 waitForNavigation 替换裸 did-navigate 等待｜b2b.ts:514-519｜humanWatch 手工测试：抖音站内点击不再等满 25s`
- [ ] `T-02-08｜humanNavigate 点击后若 500ms 内 URL 已变（同步 SPA 路由），跳过等待直接返回｜b2b.ts｜快速路径单测`
- [ ] `T-02-09｜点击目标不存在时的 loadURL 兜底保持现状（loadWcUrl）｜b2b.ts｜行为不变，单测不破坏`
- [ ] `T-02-10｜humanNavigate 增加日志：返回通道 + 目标 URL 前 60 字符，写 summary.logs（导航计数 ≤ 每页 1 条防刷屏）｜b2b.ts｜日志可读且不重复`
- [ ] `T-02-11｜b2bCruise 第 2+ 页导航处适配新返回值：in-page 导航后仍需 assertLoggedIn（URL 可能变登录页）｜b2b.ts:1058-1074｜登录早退路径单测仍绿`
- [ ] `T-02-12｜导航失败 continue 逻辑保留（未登录硬终止不变）｜b2b.ts｜T-02-11 一并验证`
- [ ] `T-02-13｜真机冒烟：抖音站内巡航 auto 模式，单页导航耗时从 ~25s 降到 ≤ 12s｜真机｜记录前后耗时对比到 8.3`
- [ ] `T-02-14｜真机冒烟：快手站内同上｜真机｜记录`
- [ ] `T-02-15｜回归单测 + tsc + 提交｜-｜EXIT 0，git log`
- [ ] `T-02-16｜deadline 命中率复核：maxPages=6 时是否能在 12 分钟内跑满｜真机｜不达则调轮间隔（记录，不改红线节奏）`

### WP-03 摘要池增产与 AI 触发链修复（S2/N2/N11/N12，30 项）

**A. collectSnippets 改造**

- [ ] `T-03-01｜入池条件重构为双通道：通道A=ICP 关键词命中（行长 ≥4）；通道B=COMPANY_LIKE 且行长 ≥6｜b2b.ts collectSnippets｜单测：7 字公司名可入池（N11 修复验证）`
- [ ] `T-03-02｜行长上限 160 提到 200，并对超长行做"首句截取"而非直接丢弃｜b2b.ts｜单测：180 字含关键词行入池且截断`
- [ ] `T-03-03｜池 key 从 line.slice(0,60) 改为整行 hash（简单 djb2/FNV，主进程侧实现）｜b2b.ts｜单测：同前缀不同尾行均入池（N12 修复验证）`
- [ ] `T-03-04｜关键词命中记录计数：keywordHits: Map<kw, count> 返回，供 S12/回看使用｜b2b.ts｜返回结构扩展不破坏旧调用（可选字段）`
- [ ] `T-03-05｜新脚本 GUEST_HEADINGS_SCRIPT：提取 document.title + h1/h2/h3 文本数组｜b2b.ts｜脚本可编译 + fixtures 测试`
- [ ] `T-03-06｜锚文本入池：GUEST_LINKS_SCRIPT 收集时同步产出 label 数组，label 命中关键词的入池（url 用链接 href）｜b2b.ts｜单测：链接锚文本命中入池`
- [ ] `T-03-07｜标题/锚文本入池与正文行共用池（key 归一），上限同 AI_DIGEST_MAX｜b2b.ts｜池满行为单测`
- [ ] `T-03-08｜collectSnippets 单测全量重跑：T-00-07 基线用例逐条对照（应增产不应丢真实命中）｜test/｜增产率记录到用例注释`

**B. 池空降级与 AI 触发链**

- [ ] `T-03-09｜定义"低质摘要"模式：池为空时，取页面主要列表文本块（每块 ≤120 字，去 UI 噪音词后 ≤30 条）入池并标记 poolQuality='low'｜b2b.ts｜单测：纯噪音页可产出低质池`
- [ ] `T-03-10｜低质池 UI 噪音词表 NOISE_TEXTS（首页/导航/登录/版权/备案等正则）独立常量并单测｜b2b.ts｜≥15 个词`
- [ ] `T-03-11｜humanStep AI 触发条件改为：aiCfg && (pool.size>0 || lowPool.size>0)；low 时 prompt 注明"来源为低质摘要，请严格把关 isCompany/confidence"｜b2b.ts:909｜触发逻辑单测`
- [ ] `T-03-12｜auto 巡航终局同理：snippetPool 空但各页低质池非空时合并触发｜b2b.ts:1184｜触发逻辑单测`
- [ ] `T-03-13｜AI 仍返回 0 线索时 events 明确写"摘要 X 条（低质 Y）未发现线索——建议回 ① 收紧 ICP 或手动翻页"｜b2b.ts｜events 断言单测`
- [ ] `T-03-14｜未配置 AI 且池空时的提示升级：明确"本页无可分析文本 + 未配置 AI"双因提示｜b2b.ts:1215｜日志文案单测`
- [ ] `T-03-15｜摘要来源标记进 digest 行格式：`[正文|标题|链接] [url] text`｜b2b.ts｜digest 拼装单测`
- [ ] `T-03-16｜真机冒烟：抖音搜索页（已登录）humanWatch，验证池产量从 0 → ≥5｜真机｜记录前后对比`
- [ ] `T-03-17｜真机冒烟：百度结果页 humanWatch 同上｜真机｜记录`
- [ ] `T-03-18｜真机冒烟：1688 列表页 humanWatch｜真机｜记录`
- [ ] `T-03-19｜真机冒烟：某 ICP 完全无关页面（如搜狐首页），验证低质池路径 + AI 0 线索提示｜真机｜记录`
- [ ] `T-03-20｜回归：五类源 buildCompanyRows 快照单测仍绿（本 WP 不应影响入库行为）｜test/｜EXIT 0`
- [ ] `T-03-21｜tsc + 提交（T-03-01..T-03-08）｜-｜git log`
- [ ] `T-03-22｜tsc + 提交（T-03-09..T-03-15）｜-｜git log`
- [ ] `T-03-23｜AI 整理产出率统计：真机 5 页样本，AI 触发率应为 100%（有 aiCfg 时）｜真机｜记录`
- [ ] `T-03-24｜AI 误报率抽检：低质池路径产出的线索人工复核 20 条，误报 ≤ 30%｜真机｜超标则调 confidence 阈值并记录`
- [ ] `T-03-25｜collectSnippets 性能：5000 字文本处理 ≤ 10ms（Node 侧 bench）｜test/｜基准断言`
- [ ] `T-03-26｜keywordHits 计数接入 events（巡航结束附"各关键词命中"摘要行）｜b2b.ts｜文案单测`
- [ ] `T-03-27｜文档同步：b2b.ts 头部注释更新"实时分析"描述｜b2b.ts｜注释与实现一致`
- [ ] `T-03-28｜真机结果回写 8.3｜本文｜4 条记录`
- [ ] `T-03-29｜执行中新发现登记到 8.4（如有）｜本文｜—`
- [ ] `T-03-30｜WP-03 收尾复盘｜本文｜—`

### WP-04 巡航搜索兜底多词多轮（S3/N3，16 项）

- [ ] `T-04-01｜删除 searchFallbackUsed 布尔，改为 searchKeywordsUsed: Set<string>｜b2b.ts:1150-1161｜编译通过，旧行为被替换`
- [ ] `T-04-02｜兜底预算常量：SEARCH_FALLBACK_BUDGET = 3（每源最多 3 个关键词构造搜索页）｜b2b.ts｜常量 + 引用`
- [ ] `T-04-03｜关键词轮换：从 keywords 中按序取未用词（跳过已用），耗尽即停兜底｜b2b.ts｜单测：3 次后不再构造`
- [ ] `T-04-04｜构造规则表化：复用 WP-01 的 SEARCH_TEMPLATES（douyin/kuaishou/baidu 三条迁过去），删除内联三元表达式｜b2b.ts + b2b-search-urls.ts｜行为等价单测`
- [ ] `T-04-05｜兜底搜索页入队优先级：直接插入 queue 头部（下一个就搜），而非队尾｜b2b.ts｜单测`
- [ ] `T-04-06｜兜底搜索页 visited 登记（防重复入队）保留并单测｜b2b.ts｜单测`
- [ ] `T-04-07｜同源约束复核：模板构造 URL 必须 startsWith(startOrigin)（s.1688.com 跨子域场景不进巡航兜底，记录原因）｜b2b.ts｜跨子域拒绝单测`
- [ ] `T-04-08｜每词兜底间隔：两次兜底搜索之间至少隔 1 个常规页（避免连续搜索指纹）｜b2b.ts｜单测：队序断言`
- [ ] `T-04-09｜兜底触发条件收紧：仅"该页链接候选 < 5 条"时触发（原来 0 条），减少无意义搜索｜b2b.ts｜阈值常量 + 单测`
- [ ] `T-04-10｜日志：每次兜底写「链接稀疏（n 条），用关键词「kw」构造搜索页（i/3）」｜b2b.ts｜文案单测`
- [ ] `T-04-11｜预算耗尽后的行为：写 events 提示"搜索词预算用尽，建议手动翻页或调整 ICP"｜b2b.ts｜events 断言`
- [ ] `T-04-12｜真机冒烟：抖音 auto 巡航，观察 3 词轮换搜索全流程｜真机｜记录`
- [ ] `T-04-13｜真机冒烟：baidu auto 巡航同上｜真机｜记录`
- [ ] `T-04-14｜回归单测 + tsc + 提交｜-｜EXIT 0`
- [ ] `T-04-15｜结果回写 8.3｜本文｜—`
- [ ] `T-04-16｜WP-04 复盘：兜底搜索对产量的贡献占比统计｜本文｜—`

### WP-05 AI 调用健壮化（S5/N6，16 项）

- [ ] `T-05-01｜maxTokens 2000 → 4000，常量 AI_MAX_TOKENS 化｜b2b.ts:648｜常量 + 引用`
- [ ] `T-05-02｜aiChatJson 失败不再静默：catch 时记录 reason 字符串（限流/超时/网络/解析）返回 {obj:null, reason}｜b2b.ts:633-655｜单测：伪造 chat 抛错断言 reason`
- [ ] `T-05-03｜chat 错误分类器 classifyChatError(e)：HTTP 429/401/超时/JSON 截断 各归类｜b2b.ts｜分类单测 ≥5 例`
- [ ] `T-05-04｜JSON 截断检测：res.text 以 '{' 开头但 '}' 缺失 → reason='truncated'｜b2b.ts｜单测`
- [ ] `T-05-05｜解析失败重试一次：truncated 时将摘要分两半各调一次，合并 leads（去重 by company+url）｜b2b.ts｜单测：mock 两次返回合并`
- [ ] `T-05-06｜重试预算：全流程 AI 调用次数上限 4 次，超出直接失败并写 reason｜b2b.ts｜单测`
- [ ] `T-05-07｜aiExtractLeads 失败时 events 写 level='error' + reason + 建议动作（retry/检查 Key）｜b2b.ts｜events 断言`
- [ ] `T-05-08｜Key 读取失败与 Key 为空区分：前者 events 写"Key 读取异常"，后者维持现状提示未配置｜b2b.ts:902-908, 984-989｜单测`
- [ ] `T-05-09｜AI 输出 defensive：leads 元素非对象/字段类型错乱时跳过该条不炸整体（现有 aiLeadsToEntries 增强）｜b2b.ts:781-797｜畸形输入单测 ≥6 例`
- [ ] `T-05-10｜confidence 缺省从 0.8 降到 0.6（保守），字段存在时用原值｜b2b.ts:787｜行为变更说明注释 + 单测`
- [ ] `T-05-11｜真机冒烟：正常 Key 下 AI 整理成功率 ≥ 90%（10 次样本）｜真机｜记录`
- [ ] `T-05-12｜真机冒烟：错误 Key 场景，events 应有明确 reason 而非"AI 整理失败"一句｜真机｜记录`
- [ ] `T-05-13｜大池压力：80 条摘要真实调用，确认无截断（或截断走分批合并成功）｜真机｜记录`
- [ ] `T-05-14｜回归单测 + tsc + 提交｜-｜EXIT 0`
- [ ] `T-05-15｜结果回写 8.3｜本文｜—`
- [ ] `T-05-16｜WP-05 复盘｜本文｜—`

### WP-06 media 提取降噪（S6/N5，26 项）

- [ ] `T-06-01｜新提取脚本 MediaExtractScript（独立于 buildExtractScript 通用路径）：候选节点 = a[class]、[class*="card"]、[class*="item"] 中"含文本 ≤80 字 + 含链接"者｜b2b.ts｜脚本可编译`
- [ ] `T-06-02｜候选打分：有直接文本（非子孙聚合）+2；含时间/点赞/评论数特征 +1；文本 >120 字 -2｜b2b.ts｜fixtures 上打分分布记录`
- [ ] `T-06-03｜title 取值策略：取候选首个块级文本子节点（≤80 字），不取 innerText 全量｜b2b.ts｜fixtures 断言：抖音卡片 title 为单条内容而非整卡`
- [ ] `T-06-04｜输出条目上限 60 保留，但打分排序后取前 60｜b2b.ts｜单测`
- [ ] `T-06-05｜buildExtractScript 分派：src.type==='media' 时走 MediaExtractScript（listSelector 用户配置时仍优先生效）｜b2b.ts:167-194｜配置优先级单测`
- [ ] `T-06-06｜NICKNAME_NOISE 从 ^$ 全串改"trim 后等长 ≤6 且命中词表"包含判断，词表扩充至 ≥30 词｜b2b.ts:314｜单测 ≥10 组正反例`
- [ ] `T-06-07｜新增 MEDIA_JUNK 正则：纯表情/纯数字/URL 字符串/长度 <4 的 title 丢弃｜b2b.ts｜单测`
- [ ] `T-06-08｜media 软筛链路重排：NICKNAME → MEDIA_JUNK →（可选）COMPANY_LIKE 提示标记（不丢弃，仅降分 1）｜b2b.ts buildCompanyRows｜行为单测：软筛只丢昵称与纯噪音`
- [ ] `T-06-09｜fixtures 基线复核：抖音 fixture 噪音率（无意义条目占比）从基线下降 ≥50%｜test/｜数据记录`
- [ ] `T-06-10｜fixtures 基线复核：百度 fixture 召回 ≥ 5 条真实结果｜test/｜数据记录`
- [ ] `T-06-11｜真机冒烟：抖音搜索页 humanWatch，DOM 兜底条目人工抽检 20 条，噪音 ≤ 30%｜真机｜记录`
- [ ] `T-06-12｜真机冒烟：快手同上｜真机｜记录`
- [ ] `T-06-13｜用户配置的 listSelector 对 media 生效路径回归（SourcesCard 配置→采集生效）｜真机｜记录`
- [ ] `T-06-14｜scoreCompany 对 media 低质条目：无关键词命中且无信号时封顶 2 分（避免垃圾过 minScore=3 线）｜b2b.ts:267-287｜单测：边界分数`
- [ ] `T-06-15｜ CompaniesCard 低分噪音观感确认：minScore=3 下 media 垃圾不可见｜真机｜记录`
- [ ] `T-06-16｜回归：bid/recruit/gongshang/b2b 四类源提取不受 MediaExtractScript 影响｜test/｜快照单测绿`
- [ ] `T-06-17｜脚本性能：抖音 fixture 执行 ≤ 50ms（jsdom bench）｜test/｜基准断言`
- [ ] `T-06-18｜MediaExtractScript 与 GUEST_LINKS_SCRIPT 结果合并去重（同 URL 同标题只留一条）｜b2b.ts｜单测`
- [ ] `T-06-19｜tsc + 提交（T-06-01..T-06-08）｜-｜git log`
- [ ] `T-06-20｜tsc + 提交（T-06-09..T-06-18）｜-｜git log`
- [ ] `T-06-21｜真机结果回写 8.3｜本文｜—`
- [ ] `T-06-22｜噪音词表/打分参数调优轮（依据 T-06-11/12 数据）｜b2b.ts｜参数记录`
- [ ] `T-06-23｜NICKNAME_NOISE/MEDIA_JUNK 词表外置为可维护常量块并注释来源｜b2b.ts｜—`
- [ ] `T-06-24｜文档同步：FALLBACK_LIST_SELECTOR.media 注释更新（标注已被 MediaExtractScript 取代）｜b2b.ts｜—`
- [ ] `T-06-25｜执行中新发现登记 8.4｜本文｜—`
- [ ] `T-06-26｜WP-06 收尾复盘｜本文｜—`

### WP-07 类型识别与去重修正（S7/N7/N8，18 项）

- [ ] `T-07-01｜guessSourceType 补规则：s.1688.com|1688.com → 'b2b'；so.com|sogou|bing|google → 'media'；gov.cn 采购类 → 'bid'｜b2b.ts:457-463｜单测每规则 ≥1 例（N7 修复验证）`
- [ ] `T-07-02｜guessSourceType 词边界修正：\bbid 正则复核（含 bidcenter 已有），补 chinabidding 完整域｜b2b.ts｜单测`
- [ ] `T-07-03｜guessSourceType 结果用于巡航 src 推断处复核：B2bSourceRow.type 一致性｜b2b.ts:821-832, 1001-1012｜两处调用点单测`
- [ ] `T-07-04｜dedupeKey 跨类型归一设计定稿：主 key 保持 `${dedupe}::${src.type}`（兼容旧数据），新增归一列或二级查找 `dedupe`（不含类型）｜设计决策写入本文 8.2｜决策记录`
- [ ] `T-07-05｜sqlite b2b_companies 增加 dedupe_norm 列的迁移脚本（CREATE TABLE IF NOT EXISTS + ALTER ... 兼容旧库）｜sqlite.ts｜迁移幂等，老库升级不丢数据`
- [ ] `T-07-06｜迁移执行测试：新建库/旧库两场景跑迁移｜test/｜两场景 EXIT 0`
- [ ] `T-07-07｜b2bCompanyUpsertBatch 写入 dedupe_norm；冲突顺序：先按 norm 查，norm 命中即合并（跨类型去重）｜sqlite.ts:2529-2569｜单测：同司 bid+media 两次入库只 1 行`
- [ ] `T-07-08｜created/deduped 计数在 norm 命中时正确（deduped+1 而非 created）｜sqlite.ts｜单测`
- [ ] `T-07-09｜历史数据回填：迁移时 UPDATE dedupe_norm = 去类型部分（字符串截取到最后一个 ::）｜sqlite.ts｜回填后抽查单测`
- [ ] `T-07-10｜cleanName 归一强度复核：'XX采购有限公司' 不应被剥成 'XX'（采购词在名称中段时保留）——改为仅剥前缀公告词｜b2b.ts:204-211｜T-00-06 用例更新并通过`
- [ ] `T-07-11｜cleanName 后缀剥离扩展：'有限公司|有限责任公司|股份有限公司|股份公司|集团|（有限合伙）' 顺序化处理（先长后短）｜b2b.ts｜单测`
- [ ] `T-07-12｜dedupeKey 生成处统一走新函数 makeDedupeKeys(rawName, srcType) 返回 {key, norm}｜b2b.ts:349｜单测`
- [ ] `T-07-13｜B2bCompanyRow 契约增加可选 dedupeNorm 字段（contract.ts），渲染层不受影响｜contract.ts｜tsc 0 错误`
- [ ] `T-07-14｜线索池 UI 重复观感验证：老库升级后跨类型重复行消失｜真机｜记录`
- [ ] `T-07-15｜回归：入库快照单测全绿（新列不破坏旧行为）｜test/｜EXIT 0`
- [ ] `T-07-16｜tsc + 提交（分两波：识别修正 / 去重迁移）｜-｜git log ×2`
- [ ] `T-07-17｜真机结果回写 8.3｜本文｜—`
- [ ] `T-07-18｜WP-07 复盘｜本文｜—`

### WP-08 webview 定位与登录态增强（S8/N9/N10，18 项）

- [ ] `T-08-01｜findGuestWebContents 兜底匹配从全等改为「origin 相同 && 路径前缀匹配（前 2 段）」｜b2b.ts:469-481｜单测：query 变化仍可命中`
- [ ] `T-08-02｜多候选歧义处理：多个 webview 命中时按"最近活跃"（webContents 内部不可得则取第一个并写日志）｜b2b.ts｜单测：多候选不炸`
- [ ] `T-08-03｜找不到时错误信息增强：列出当前所有 webview 的 URL 前 60 字符，帮助用户定位｜b2b.ts:843-846, 993-996｜日志文案单测`
- [ ] `T-08-04｜渲染层 webContentsId 生命周期审计：EmbedBrowser webview 销毁/重挂时置空或更新 id｜src/components（定位 webview 标签文件）｜代码走查记录 + 修复（如需）`
- [ ] `T-08-05｜assertLoggedIn 文本扫描范围 2000 → 6000 字符｜b2b.ts:541-544｜常量化`
- [ ] `T-08-06｜登录文案表分域化：LOGIN_TEXT_PATTERNS: {douyin:[], kuaishou:[], zhipin:[], qcc:[]}，按 host 选择，通用词兜底｜b2b.ts:539-553｜单测：抖音专属词不在百度页误报`
- [ ] `T-08-07｜浮层检测增强：querySelector 探测常见登录弹窗结构（[class*="login"] [class*="modal"], [class*="passport"]）作为第三判据｜b2b.ts｜fixtures 单测`
- [ ] `T-08-08｜误报防线：搜索结果页含"登录"字样（如结果标题）不应误判——判据要求 ≥2 条同时命中（URL 或 弹窗结构 + 文案）｜b2b.ts｜单测：正常结果页不触发`
- [ ] `T-08-09｜assertLoggedIn 抛错信息统一带站点名（源 name/host），toast 可读｜b2b.ts｜文案单测`
- [ ] `T-08-10｜未登录早退路径全链路复核：auto 巡航每页导航后 + humanStep 启动时，行为一致｜b2b.ts:850-858, 1040-1048, 1062-1071｜三处调用点走查记录`
- [ ] `T-08-11｜真机冒烟：抖音退出登录后开巡航，应在首轮滚动前被拦截｜真机｜记录拦截时机与文案`
- [ ] `T-08-12｜真机冒烟：BOSS 直聘未登录 humanStep，验证 gongshang/recruit 判据｜真机｜记录`
- [ ] `T-08-13｜真机冒烟：百度（无需登录）不应被误拦｜真机｜记录`
- [ ] `T-08-14｜登录态结果缓存：同一 URL 30s 内不重复探测（巡航每页导航后调用频繁）｜b2b.ts｜缓存单测`
- [ ] `T-08-15｜回归单测 + tsc + 提交｜-｜EXIT 0`
- [ ] `T-08-16｜真机结果回写 8.3｜本文｜—`
- [ ] `T-08-17｜执行中新发现登记 8.4｜本文｜—`
- [ ] `T-08-18｜WP-08 收尾复盘｜本文｜—`

### WP-09 自动搜索注入（S10，26 项）

**A. 注入脚本与安全边界**

- [ ] `T-09-01｜新脚本 GUEST_SEARCH_FILL：按 host 定位搜索框选择器表（baidu:#kw/#form input[name=wd]；douyin:input[data-e2e=...]；kuaishou:.search-input 等），找不到返回 null｜b2b.ts｜fixtures/真机逐站验证记录`
- [ ] `T-09-02｜填值方式：native setter（Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set）+ input/change 事件派发（绕 React 受控组件）｜b2b.ts｜单测/真机：输入后 React 状态生效`
- [ ] `T-09-03｜提交方式：仅 keydown Enter（bubbles:true）或点击 button[type=submit]/搜索按钮；不注入表单 submit()｜b2b.ts｜安全边界注释`
- [ ] `T-09-04｜红线自检注释：本脚本只填搜索框 + 提交搜索，绝不触碰登录/点赞/关注等元素｜b2b.ts｜代码评审通过`
- [ ] `T-09-05｜注入失败静默降级：返回 {ok:false, reason}，调用方回退 URL 构造（WP-01/04 路径）｜b2b.ts｜单测`

**B. 接入巡航**

- [ ] `T-09-06｜兜底优先级重构：链接稀疏时 先 GUEST_SEARCH_FILL（人类路径）→ 失败再 URL 构造｜b2b.ts:1150 附近｜顺序单测`
- [ ] `T-09-07｜B2bCruiseInput 增加可选 allowSearchFill: boolean（默认 true，用户可关）｜contract.ts｜契约兼容`
- [ ] `T-09-08｜CruiseCard 增加开关 UI「允许自动填搜索框」｜src/components/b2b/CruiseCard.tsx｜开关状态传入 store`
- [ ] `T-09-09｜store 透传 allowSearchFill 到 bridge.b2b.cruise / cruiseHumanStep｜src/store/b2b.ts｜参数链路走查`
- [ ] `T-09-10｜humanWatch 单步也可选触发：用户点「分析本页」前如页面是搜索框页（无结果），提示可一键搜索｜b2b.ts + store｜交互走查记录`
- [ ] `T-09-11｜搜索后等待：GUEST_SEARCH_FILL 成功后 waitForNavigation + 2-4s 渲染停顿｜b2b.ts｜时序单测`
- [ ] `T-09-12｜每源搜索注入频次上限 3 次/24h（沿用 WP-04 预算，共用计数）｜b2b.ts｜单测`
- [ ] `T-09-13｜日志/events：注入成功写「已用人类路径搜索「kw」」，失败写 reason｜b2b.ts｜文案单测`

**C. 验证**

- [ ] `T-09-14｜真机：baidu 注入搜索"机械制造"出结果页｜真机｜记录`
- [ ] `T-09-15｜真机：douyin（登录）注入搜索｜真机｜记录`
- [ ] `T-09-16｜真机：kuaishou（登录）注入搜索｜真机｜记录`
- [ ] `T-09-17｜真机：1688 注入搜索（s.1688.com 场景仅 fill 不适用时记录降级）｜真机｜记录`
- [ ] `T-09-18｜真机：zhipin 未登录注入 → 应被 assertLoggedIn 拦截而非盲跑｜真机｜记录`
- [ ] `T-09-19｜关开关回归：allowSearchFill=false 时全走 URL 构造｜真机｜记录`
- [ ] `T-09-20｜风控观察：连续 3 次注入搜索后无验证码/异常重定向｜真机｜记录（异常即停并上报）`
- [ ] `T-09-21｜回归单测 + tsc + 提交（A 段）｜-｜git log`
- [ ] `T-09-22｜回归单测 + tsc + 提交（B 段）｜-｜git log`
- [ ] `T-09-23｜结果回写 8.3｜本文｜—`
- [ ] `T-09-24｜选择器表维护说明写入 SourcesCard 帮助文案（站点改版后用户可自配）｜src/components/b2b/SourcesCard.tsx｜—`
- [ ] `T-09-25｜执行中新发现登记 8.4｜本文｜—`
- [ ] `T-09-26｜WP-09 收尾复盘｜本文｜—`

### WP-10 就绪等待条件化 + 诊断事件 + 进度细化（S9/S11/S12/N13/N14，20 项）

- [ ] `T-10-01｜container.ts 新增 waitReady(c, {selector?, timeoutMs})：选择器出现或超时即返｜container.ts｜单测（jsdom 不可用时以轮询逻辑单测代替）`
- [ ] `T-10-02｜sleepWaitUrl 保留但 b2bCollect 改用 waitReady(selector 按 WP-01 选择器表)｜container.ts + b2b.ts:406｜行为对比记录`
- [ ] `T-10-03｜waitReady 超时策略：超时不是错误，返回当前 URL + ready=false，调用方记 reason｜container.ts｜单测`
- [ ] `T-10-04｜B2bSourceResult 契约扩展：{name, count, error?, reason?}，reason 枚举：no-template|not-logged-in|selector-miss|timeout|empty-page｜contract.ts｜契约兼容（可选字段）`
- [ ] `T-10-05｜b2bCollect 各失败/空产分支写 reason（替换现有裸 error 字符串处保留 error 兼容）｜b2b.ts:413, 432｜reason 断言单测`
- [ ] `T-10-06｜reason 中文映射表 REASON_LABELS（渲染层用）｜src/store/b2b.ts 或 components｜映射单测`
- [ ] `T-10-07｜CruiseCard/SourcesCard 结果列表渲染 reason 徽章（未登录/选择器失配/超时…）｜src/components/b2b/｜UI 走查`
- [ ] `T-10-08｜"选择器失配" reason 附带跳转动作：gotoSources（去数据源配置选择器）｜contract EventAction 扩展 + 组件｜按钮渲染走查`
- [ ] `T-10-09｜批量采集进度事件细化：phase=loading 时 detail 带「关键词 j/N」｜b2b.ts:400-401｜事件单测`
- [ ] `T-10-10｜store 进度文案适配（T-01-25 基础上合并）｜src/store/b2b.ts｜走查`
- [ ] `T-10-11｜summary.logs 汇总行追加"按 reason 分布"统计行｜b2b.ts｜文案单测`
- [ ] `T-10-12｜waitReady 全源接入后总耗时对比：8 源采集耗时下降 ≥ 20%（或记录无收益结论）｜真机｜数据记录`
- [ ] `T-10-13｜真机：制造"选择器失配"场景（改坏一个源的选择器），验证 reason 徽章与跳转｜真机｜记录`
- [ ] `T-10-14｜真机：制造"超时"场景（断网加载），验证 reason=timeout 且批次继续｜真机｜记录`
- [ ] `T-10-15｜回归单测 + tsc + 提交（container 段）｜-｜git log`
- [ ] `T-10-16｜回归单测 + tsc + 提交（契约/UI 段）｜-｜git log`
- [ ] `T-10-17｜真机结果回写 8.3｜本文｜—`
- [ ] `T-10-18｜执行中新发现登记 8.4｜本文｜—`
- [ ] `T-10-19｜旧日志兼容抽查：store 的【登录态】前缀检测逻辑不受新文案影响｜src/store/b2b.ts:374｜走查`
- [ ] `T-10-20｜WP-10 收尾复盘｜本文｜—`

### WP-11 集成验收与回归（16 项）

- [ ] `T-11-01｜全量单测套件跑绿｜test/｜EXIT 0`
- [ ] `T-11-02｜tsc --noEmit 全仓 0 错误｜-｜EXIT 0`
- [ ] `T-11-03｜全链路真机剧本 A：新用户零状态 → 生成 ICP → 选百度 → 确认 → humanWatch 分析本页 → 线索池 ≥1 → 入 CRM｜真机｜逐步录屏/截图存档`
- [ ] `T-11-04｜全链路真机剧本 B：抖音已登录 → auto 巡航（3 词兜底）→ 线索 ≥5｜真机｜记录`
- [ ] `T-11-05｜全链路真机剧本 C：1688 → b2b 类型识别正确 → 提取非噪音｜真机｜记录`
- [ ] `T-11-06｜全链路真机剧本 D：未登录抖音 → 首轮拦截 + 事件文案正确｜真机｜记录`
- [ ] `T-11-07｜全链路真机剧本 E：无 AI Key → 降级路径提示完整、media 低置信线索可见｜真机｜记录`
- [ ] `T-11-08｜全链路真机剧本 F：老库升级（含旧 dedupe_key 数据）→ 迁移成功、跨类型去重生效｜真机｜记录`
- [ ] `T-11-09｜性能验收：8 源批量采集 ≤ 5 分钟；auto 巡航 6 页 ≤ 12 分钟且无 25s 空等｜真机｜计时记录`
- [ ] `T-11-10｜风控验收：三站点连续 3 天每日 2 次巡航无验证码（观察期）｜真机｜记录`
- [ ] `T-11-11｜产量验收（对齐上轮文档第六节口径）：登录 + AI 配置下抖音单轮 ≥5 条；结构化站点 10–40 条｜真机｜达标与否结论`
- [ ] `T-11-12｜误报验收：线索池抽样 30 条，非企业/无关线索 ≤ 30%｜人工｜抽检表`
- [ ] `T-11-13｜本文 8.3 执行记录补全（所有 WP 冒烟数据汇总成表）｜本文｜—`
- [ ] `T-11-14｜上轮文档（优化方案）追加"2026-09-26 二次改造"交叉引用｜B2B获客模块优化方案.md｜链接互指`
- [ ] `T-11-15｜遗留问题清单移交 P2（API 接入、选择器自动校准等）｜本文 8.5｜—`
- [ ] `T-11-16｜最终提交与 tag（如 b2b-v3-refine）｜-｜git log/tag`

---

## 七、依赖与顺序图

```
WP-00（基线/单测/fixtures）
  ├─→ WP-01（批量采集搜索化）──→ WP-04（兜底多词）──→ WP-09（搜索注入）
  ├─→ WP-02（SPA 导航）──────────────────────────────┘（导航等待被 09 复用）
  ├─→ WP-03（摘要池/AI 触发链）──→ WP-05（AI 健壮化）
  ├─→ WP-06（media 降噪）
  ├─→ WP-07（类型/去重，含 sqlite 迁移）
  ├─→ WP-08（webview 定位/登录态）
  └─→ WP-01 ──→ WP-10（等待条件化/诊断事件）
全部 ──→ WP-11（集成验收）
```

并行建议：WP-02 / WP-06 / WP-07 / WP-08 相互独立可并行；WP-01 → WP-04 → WP-09 必须串行；WP-03 → WP-05 串行。

---

## 八、执行记录（执行时实时填写）

### 8.1 代码基线表（T-00-01..03 填写）

（待填：函数签名、容器 API、契约字段清单）

### 8.2 设计决策记录（T-07-04 等填写）

（待填：dedupe 归一方案等）

### 8.3 真机冒烟记录

| 日期 | 任务号 | 站点/模式 | 结果 | 数据 |
| --- | --- | --- | --- | --- |
| | | | | |

### 8.4 执行中新发现（增补问题池）

（待填：清单外新问题，走增补评审后转任务）

### 8.5 遗留/移交 P2

（待填）
