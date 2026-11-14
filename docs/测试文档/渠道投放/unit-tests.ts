/**
 * 渠道账号 · 投放功能 单元测试用例（OP-25/OP-26 自查）
 *
 * 覆盖纯逻辑模块（不依赖 Electron 运行时）：
 *   - electron/shared/publish-flow.ts   发布记录状态机（半自动工作流）
 *   - electron/shared/ticket-flow.ts    工单状态机（全端唯一权威）
 *   - src/services/publish/registry.ts  投放平台映射
 *   - src/components/online-ops/shared-constants.ts 平台元数据完整性
 *
 * 运行方式：test/渠道投放/run-unit-tests.mjs（esbuild 打包后 node 执行）
 */

import {
  canAdvancePublishRecord,
  isPublishRecordTerminal,
  sessionVerdictOf,
} from '../../electron/shared/publish-flow';
import {
  TICKET_FLOW,
  canAdvanceTicket,
  isTicketTerminal,
  nextTicketStatuses,
} from '../../electron/shared/ticket-flow';
import { toChannelPlatform, MODE_LABEL } from '../../src/services/publish/registry';
import { PLATFORM_LABEL } from '../../src/components/online-ops/shared-constants';

/* ------------------------------ 极简测试框架 ------------------------------ */

let pass = 0;
let fail = 0;
const failures: string[] = [];
const results: string[] = [];

function t(name: string, fn: () => void) {
  try {
    fn();
    pass++;
    results.push(`PASS  ${name}`);
  } catch (e) {
    fail++;
    const msg = (e as Error).message;
    failures.push(`${name}: ${msg}`);
    results.push(`FAIL  ${name} —— ${msg}`);
  }
}

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

function assertThrows(fn: () => void, msg: string) {
  try {
    fn();
    throw new Error(`未抛出预期异常（${msg}）`);
  } catch (e) {
    if ((e as Error).message.includes('未抛出预期异常')) throw e;
  }
}

/* ------------------------------ 1. 发布记录状态机（半自动工作流） ------------------------------ */

t('发布状态机 · Pending → DraftSaved（脚本入草稿箱）', () => {
  assert(canAdvancePublishRecord('Pending', 'DraftSaved'), 'Pending 应允许推进到 DraftSaved');
});

t('发布状态机 · Pending → Published（手动发布包直接确认）', () => {
  assert(canAdvancePublishRecord('Pending', 'Published'), 'Pending 应允许跳步到 Published');
});

t('发布状态机 · Pending → Failed', () => {
  assert(canAdvancePublishRecord('Pending', 'Failed'), 'Pending 应允许推进到 Failed');
});

t('发布状态机 · DraftSaved → Published（投放中心审批发布）', () => {
  assert(canAdvancePublishRecord('DraftSaved', 'Published'), 'DraftSaved 应允许推进到 Published');
});

t('发布状态机 · DraftSaved → Failed', () => {
  assert(canAdvancePublishRecord('DraftSaved', 'Failed'), 'DraftSaved 应允许推进到 Failed');
});

t('发布状态机 · 非法推进全部拒绝', () => {
  assert(!canAdvancePublishRecord('Pending', 'Pending'), '同状态不可推进');
  assert(!canAdvancePublishRecord('DraftSaved', 'DraftSaved'), '同状态不可推进');
  assert(!canAdvancePublishRecord('DraftSaved', 'DraftSaved'), 'DraftSaved 不可自转');
  assert(!canAdvancePublishRecord('Published', 'Pending'), 'Published 不可回退');
  assert(!canAdvancePublishRecord('Published', 'DraftSaved'), 'Published 不可回退到草稿');
  assert(!canAdvancePublishRecord('Published', 'Failed'), 'Published 不可回退');
  assert(!canAdvancePublishRecord('Failed', 'Pending'), 'Failed 不可回退');
  assert(!canAdvancePublishRecord('Failed', 'Published'), 'Failed 不可直接转 Published');
  assert(!canAdvancePublishRecord('Failed', 'DraftSaved'), 'Failed 不可回退到草稿');
});

t('发布状态机 · 终态判定', () => {
  assert(isPublishRecordTerminal('Published'), 'Published 是终态');
  assert(isPublishRecordTerminal('Failed'), 'Failed 是终态');
  assert(!isPublishRecordTerminal('Pending'), 'Pending 非终态');
  assert(!isPublishRecordTerminal('DraftSaved'), 'DraftSaved 非终态');
});

/* ------------------------------ 2. 工单状态机 ------------------------------ */

t('工单状态机 · 运营执行工单流转路径正确', () => {
  const flow = TICKET_FLOW.OperationalExecution;
  assert(flow.join(',') === 'Pending,InProgress,Completed', `运营工单流转应为 Pending→InProgress→Completed，实际 ${flow.join(',')}`);
});

t('工单状态机 · 正向推进合法', () => {
  assert(canAdvanceTicket('OperationalExecution', 'Pending', 'InProgress'), 'Pending → InProgress 合法');
  assert(canAdvanceTicket('OperationalExecution', 'InProgress', 'Completed'), 'InProgress → Completed 合法');
});

t('工单状态机 · 回退与同状态推进拒绝', () => {
  assert(!canAdvanceTicket('OperationalExecution', 'InProgress', 'Pending'), '不可回退');
  assert(!canAdvanceTicket('OperationalExecution', 'Pending', 'Pending'), '同状态不可推进');
  assert(!canAdvanceTicket('OperationalExecution', 'Completed', 'InProgress'), '终态不可再推进');
  assert(!canAdvanceTicket('OperationalExecution', 'Completed', 'Completed'), '终态不可自转');
});

t('工单状态机 · 终止（Terminated）可从任意非终态进入', () => {
  assert(canAdvanceTicket('OperationalExecution', 'Pending', 'Terminated'), 'Pending 可终止');
  assert(canAdvanceTicket('OperationalExecution', 'InProgress', 'Terminated'), 'InProgress 可终止');
  assert(!canAdvanceTicket('OperationalExecution', 'Completed', 'Terminated'), '终态不可终止');
});

t('工单状态机 · 下一步候选正确', () => {
  const next = nextTicketStatuses('OperationalExecution', 'Pending');
  assert(next.join(',') === 'InProgress,Completed,Terminated', `Pending 的下一步应为 InProgress/Completed/Terminated，实际 ${next.join(',')}`);
});

t('工单状态机 · 终态判定', () => {
  assert(isTicketTerminal('Completed'), 'Completed 是终态');
  assert(isTicketTerminal('Terminated'), 'Terminated 是终态');
  assert(!isTicketTerminal('InProgress'), 'InProgress 非终态');
});

/* ------------------------------ 3. 平台映射（内容 → 渠道一致性） ------------------------------ */

t('平台映射 · 5 个渠道全部可映射', () => {
  for (const p of ['TikTok', 'WeChatChannels', 'OfficialAccount', 'RedNote', 'Kuaishou']) {
    assert(toChannelPlatform(p) === p, `${p} 应可映射到渠道平台`);
  }
});

t('平台映射 · 未知平台返回 null', () => {
  assert(toChannelPlatform('Unknown') === null, '未知平台应返回 null');
});

t('平台元数据 · 5 个渠道中文标签完整', () => {
  const expected: Record<string, string> = {
    TikTok: '抖音',
    WeChatChannels: '视频号',
    OfficialAccount: '公众号',
    RedNote: '小红书',
    Kuaishou: '快手',
  };
  for (const [p, label] of Object.entries(expected)) {
    assert(PLATFORM_LABEL[p as keyof typeof PLATFORM_LABEL] === label, `${p} 标签应为「${label}」`);
  }
});

t('模式标签 · 半自动模式标签存在', () => {
  assert(MODE_LABEL['semi-auto'] === '半自动', 'semi-auto 模式标签应为「半自动」');
});

/* ------------------------------ 4. 会话有效性判定（登录态监控口径） ------------------------------ */

t('会话快照判定 · 平台域无 Cookie = 登录态失效', () => {
  assert(sessionVerdictOf(0) === 'none', '0 条 Cookie 应判定 none');
});

t('会话快照判定 · 有 Cookie = 可能有效（精确判定走深度探测）', () => {
  assert(sessionVerdictOf(3) === 'present', '有 Cookie 应判定 present');
});

/* ------------------------------ 汇总输出 ------------------------------ */

console.log('=== 渠道账号 · 投放功能 单元测试结果 ===');
console.log(`通过 ${pass} / 失败 ${fail}`);
for (const line of results) console.log(line);
if (failures.length) {
  console.log('\n=== 失败明细 ===');
  for (const f of failures) console.log(f);
  process.exit(1);
}
console.log('\n全部通过 ✓');
