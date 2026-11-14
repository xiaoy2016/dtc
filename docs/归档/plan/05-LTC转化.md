# LTC 转化 · 模块规划

> 模块路径：`src/components/LTCManagement.tsx`（138 行，全项目最薄模块）
> 规划时间：2026-09-07

---

## 一、模块现状

- 仅有合同列表展示与状态更新的骨架（138 行）。
- 数据为前端种子数据；与线索、工单无任何关联。
- 是「线索 → 成交」漏斗的最后一环，也是当前最薄弱环节。

## 二、下一阶段开发内容

### P1 · 合同持久化与全链路关联

**数据模型（SQLite 新增）**：

```sql
CREATE TABLE IF NOT EXISTS contracts (
  id           TEXT PRIMARY KEY,
  no           TEXT NOT NULL,         -- 合同编号
  lead_id      TEXT,                  -- 关联线索
  customer     TEXT NOT NULL,         -- 客户名称
  amount       REAL NOT NULL,
  status       TEXT NOT NULL,         -- Draft | Signed | InDelivery | Completed
  signed_at    TEXT,
  items        TEXT,                  -- 合同明细（JSON：品类/规格/数量）
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
```

**主进程新增 IPC**：`contracts:crud`、`contracts:byLead`。

### P1 · 线索成交闭环

- 线索（Qualified）→ 「转合同」动作：带入客户信息创建合同，线索状态自动流转为 Converted。
- 合同状态与 CDS 交付同步：Signed → InDelivery（关联服务追踪工单，如量尺/设计完成后进入交付）→ Completed。

### P2 · LTC 转化漏斗数据化

- 与运营看板联动：漏斗（线索 → 跟进 → 合同 → 交付）全部基于真实 leads/tickets/contracts 聚合。

## 三、验收标准

| 里程碑 | 验收 |
| --- | --- |
| 合同落库 | 合同 CRUD 全走 SQLite |
| 成交闭环 | 线索转合同 → 状态流转 → 交付完成全链路可追溯 |
| 漏斗真实 | 看板漏斗数据来自真实聚合 |
