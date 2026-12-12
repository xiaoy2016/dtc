# 内容 → 线索转化判断依据 v1（v17.8）

> WorkBuddy 读到社媒内容后，**必须按本口径逐条判断**是否可转化为线索，并用 `zhike_assess_conversion` 留痕（verdict / score / signals / evidence / excludedReasons）。
> 判断是"内容 → 线索"的闸门，不是线索分级（grade A/B/C）；二者正交。

## 1. 打分口径（满分 100）

| 信号 code | 条件 | 权重 |
|---|---|---|
| `factory_subject` | 主体是工厂/制造企业（有厂名、产线、车间、设备语境） | +30 |
| `mes_dashboard_demand` | 明确提到 MES / 大屏 / 数字孪生 / 可视化看板 / 生产数据大屏 / 设备联网 | +35 |
| `pre_purchase_stage` | 选型 / 询价 / 招标前 / 改造升级 / 想找供应商 | +25 |
| `reachable` | 评论作者有企业身份 / 联系方式 / 主页公司信息 | +10 |

**结论阈值**：
- `convert`：score ≥ 70
- `hold`：40 ≤ score < 70
- `discard`：score < 40，或命中任一排除项

## 2. 排除项（命中即 discard，score 可为 0）

| code | 说明 |
|---|---|
| `bid_site_source` | 来源是采购招标网站（用户硬约束） |
| `award_notice` | 中标 / 成交公告（机会已过） |
| `non_manufacturing` | 非制造业主体 |
| `generic_tech_talk` | 泛科技话题、无采购语义 |
| `student_or_job` | 学生作业 / 招聘文案 / 营销软文 |

## 3. 写入示例

```jsonc
// zhike_assess_conversion（v18.1 T1：判断在写线索之前，用 subjectRef 内容主体）
{
  "subjectRef": "https://www.youtube.com/watch?v=...",  // 或 snap-xxxx / ds-xxxx 采集记录 id
  "verdict": "convert",
  "score": 80,
  "criteriaVersion": "v1",
  "signals": [
    { "code": "factory_subject", "detail": "评论自称「我们注塑厂」", "weight": 30 },
    { "code": "mes_dashboard_demand", "detail": "想上 MES 把车间数据做看板", "weight": 35 },
    { "code": "pre_purchase_stage", "detail": "正在选型，问哪家好", "weight": 25 }
  ],
  "evidence": [
    { "snapshotId": "snap-xxxx", "url": "https://www.youtube.com/watch?v=...", "quote": "我们注塑厂想上MES，车间数据做个大屏，正在选型" }
  ],
  "excludedReasons": [],
  "campaignId": "fy-mes-dashboard-10"
}
```

> 主体三选一：`subjectRef`（内容，写线索前用）/ `commentLeadId` / `leadId`。先判断（F3）→ verdict=convert 再写线索+策略（F4）；对已存在的线索补判断时用后两者。
> verdict=discard / hold 的内容不写线索，但判断已留痕，可回流为经验。

## 4. 正例 / 反例

**正例（convert 90）**：「我们五金厂刚改产线，想找 MES 供应商，顺便把生产数据做大屏看板，有推荐的吗？」→ factory_subject + mes_dashboard_demand + pre_purchase_stage + reachable（有主页公司）。

**反例（discard）**：「这个 MES 系统我用过，挺好的」→ 无主体、无需求、无阶段，score 0；或来源 ccgp 中标公告 → `award_notice` 直接排除。

## 5. 经验回流

每条判断结束后，把"哪类信号有效、哪类误判"写进 `zhike_record_experience`（category=`judgment`），confidence 按实证强度给 0~1。下一轮开工前 `zhike_list_experience({category:'judgment', minConfidence:0.6})` 读取并微调信号权重（criteriaVersion 升 v2 时在 skill 文档同步）。
