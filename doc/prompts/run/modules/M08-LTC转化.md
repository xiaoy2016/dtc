# M08 · LTC 转化

| 项 | 内容 |
| --- | --- |
| 入口 | `src/components/LTCManagement.tsx` |
| IPC | `contract:*` |
| 数据表 | `contracts` |
| 依赖 | 06 线索管理、07 服务追踪、01 运营看板 |
| 架构依赖 | ARCH R1：契约就绪（`contract:*` 7 通道四处齐全）。无架构层阻塞；合同状态机 `Quoted/Signed/Paid/Completed` 由 `contract.ts` 类型约束 + `LTCManagement.tsx` 内 `CONTRACT_STATUS_META` 统一消费（UI 只消费）。主进程侧校验列为后续增强项（非阻塞）。无剩余阻塞项 |

## C · 约束

已注入 `doc/prompts/shared/00-全局约束.md`。追加：

1. 合同状态机（`Quoted / Signed / Paid / Completed`）集中定义，UI 只消费。
2. 合同必须绑定线索（`lead_id`），形成「线索 → 工单 → 合同」闭环，禁止无源合同。
3. 金额使用数值字段并做非法值校验（负数、空值、超大值）。
4. 交付相关字段（`cds_delivery_id` 等）只允许在 contract API 内读写。

## E · 执行

```text
【DEV · LTC 转化 · T<编号>】<目标>
已注入 doc/prompts/shared/00-全局约束.md，遵循 M08 约束。

1. 数据层：contract API 四处同步；字段变更走 SQLite 迁移。
2. 逻辑层：从线索或工单发起合同创建，回写关联 id；统计口径走 services 纯函数。
3. UI：合同列表 / 详情 / 状态流转 / 金额汇总；空态与异常态齐备。
4. 校验：typecheck + 重启客户端：线索成交 → 生成合同 → 状态推进到完成 → 看板成交数据同步。
5. 回归：看板漏斗口径与本模块状态一致。
```

## E · 评估

自评估与打勾：执行 `doc/prompts/run/SELF-自评估打勾.md`，通过项在 `doc/prompts/run/STATUS.md` 勾选并回写评估记录。

重点判分：数据正确性（关联与金额）、需求完整性（闭环可走通）、交互与视觉（状态流转清晰）。
