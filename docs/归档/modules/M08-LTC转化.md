# M08 · LTC 转化（修复节点）

## 一、模块现状

- 入口：`src/components/LTCManagement.tsx`（212 行，**散落在根级**，违反目录化规范）。
- 数据：`contracts` 表经 contracts store；合同创建绑 `leadId`；看板成交金额取自本表。
- 状态机：`CONTRACT_STATUS_META`（lib/labels.ts）统一消费；本地有 `fmtAmount` 冗余别名。
- v0.1 评估：R1 92 分 PASS（主进程侧校验列为后续增强）。

## 二、本节点问题

| 编号 | 级别 | 问题 | 动作 |
| --- | --- | --- | --- |
| ISS-M08-01 | Minor | 入口未目录化 | 移入 `ltc-conversion/index.tsx` |
| ISS-M08-02 | Minor | `fmtAmount` 冗余别名 | 移除，直接消费 formatCurrency |
| ISS-M08-03 | Minor(P2) | 合同主进程侧校验缺失 | 悬置 P2，不改代码 |

## 三、执行提示词

```
【角色】你是智客 DTC 项目 LTC 转化模块的重构工程师，只做搬移与最小清理，不改任何行为。

C · 约束
已注入 dev/doc2/01-公共约束.md（全文视同本提示词的一部分，冲突时以 01 为准）。
本节点特有约束：
1. 目录化 = 纯移动：内容零改动，只改 import 路径与 App.tsx 引用点。
2. 移除 fmtAmount 别名属于等价替换（fmtAmount(n) ≡ formatCurrency(n)），禁止顺手改格式行为。
3. ISS-M08-03（主进程侧校验）本轮不实施，只保留登记。

E · 执行
1. ISS-M08-01 目录化：
   a) 移动 src/components/LTCManagement.tsx → src/components/ltc-conversion/index.tsx；
   b) 全仓搜索 LTCManagement import（App.tsx 等），更新路径；确认无残留旧路径。
2. ISS-M08-02 别名清理：删除本地 fmtAmount 定义，全部替换为直接 import { formatCurrency } from '../../lib/utils'。
3. 核对 ContractStatusBadge（A00 重命名）引用完整；CONTRACT_STATUS_META 仍唯一消费 lib/labels.ts。
4. 验证：npx tsc --noEmit 零错误；grep 确认 src/components 根级已无 LTCManagement.tsx、全仓无 fmtAmount。

E · 评估
- 硬门槛：tsc 零错误；根级无模块入口残留；金额格式行为不变。
- 输出四块：改动清单 / 验证结果 / 评估 / 打勾回写（02-问题清单 ISS-M08-01/02 与本文打勾区）。
```

## 四、打勾区

- [x] C · 公共约束已注入并确认
- [x] ISS-M08-01：入口目录化为 ltc-conversion/index.tsx，App.tsx 引用点同步，根级无残留
- [x] ISS-M08-02：fmtAmount 别名移除（2 处调用改为直接消费 formatCurrency，格式行为不变）
- [x] CONTRACT_STATUS_META 仍唯一消费 lib/labels.ts
- [x] `npx tsc --noEmit` 零错误（2026-09-21 实测 EXIT 0，grep fmtAmount/旧路径归零）
- [x] 02-问题清单已回写打勾
