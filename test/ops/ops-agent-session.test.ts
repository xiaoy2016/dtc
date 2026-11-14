/**
 * 运营 Agent 会话 store / 编排服务单测（T8 · FR-A6/FR-A7）
 * 覆盖：消息流与轮次裁剪、确认生命周期与过期、幂等重放、审计、
 * 持久化与恢复、LLM 循环（只读闭环 / schema 拒绝纠错 / 写操作挂起确认 /
 * 确认执行 / 版本失效 / 停止语义）。
 */
import './helpers/env';
import { describe, it, expect, beforeEach, vi } from 'vitest';

// LLM 层 mock：编排循环只依赖 chat / abortChat 两个入口
vi.mock('@/services/llm', () => ({
  chat: vi.fn(),
  abortChat: vi.fn(async () => {}),
  chatText: vi.fn(async () => ''),
  ensureModelConfigured: vi.fn(),
  DEFAULT_SYSTEM_PROMPT: 'mock',
}));

import { chat } from '@/services/llm';
import {
  useOpsAgentStore,
  CONFIRM_TTL_MS,
  canAcceptInput,
  ACTIVE_PHASES,
} from '@/store/ops-agent';
import {
  runAgentTurn,
  confirmAgentWrite,
  cancelAgentWrite,
  stopAgentTurn,
} from '@/services/ops-agent';
import { useOnlineOpsStore, todayStr } from '@/store/online-ops';
import { useTicketsStore } from '@/store/tickets';
import type { ScheduleItem } from '@/types';
import { memStore, resetMemStore } from './helpers/env';

const chatMock = vi.mocked(chat);

function seedItem(patch: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id: patch.id ?? 'sch-1',
    date: patch.date ?? todayStr(),
    platform: patch.platform ?? 'TikTok',
    title: patch.title ?? '测试排期',
    type: patch.type ?? 'Video',
    status: patch.status ?? 'Planned',
    ...patch,
  } as ScheduleItem;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetMemStore();
  useOpsAgentStore.getState().resetSession();
  useOpsAgentStore.setState({ hydrated: true, idempotency: {}, audit: [] });
  useOnlineOpsStore.setState({ items: [], plans: [], opsPlan: null });
  useTicketsStore.setState({ items: [] });
});

/* ------------------------------ Store 层 ------------------------------ */

describe('会话 store（T4 会话基建）', () => {
  it('消息追加与角色标记', () => {
    const s = useOpsAgentStore.getState();
    s.appendMessage({ role: 'user', text: '今天有什么待办？' });
    s.appendMessage({ role: 'agent', text: '有 2 条。' });
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe('user');
    expect(msgs[1].card).toBeUndefined();
  });

  it('超过 20 轮后早期消息收敛为摘要，保留最近轮次', () => {
    const s = useOpsAgentStore.getState();
    for (let i = 0; i < 22; i++) {
      s.appendMessage({ role: 'user', text: `问题 ${i}` });
      s.appendMessage({ role: 'agent', text: `回答 ${i}` });
    }
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[0].role).toBe('note');
    expect(msgs[0].text).toContain('早期对话摘要');
    // 摘要包含早期内容
    expect(msgs[0].text).toContain('回答');
    // 最近轮次保留在消息流中
    expect(msgs.some((m) => m.text === '问题 21')).toBe(true);
    expect(msgs.some((m) => m.text === '回答 21')).toBe(true);
    // 用户消息数量被控制在阈值附近（20 轮窗口 + 摘要）
    const userCount = msgs.filter((m) => m.role === 'user').length;
    expect(userCount).toBeLessThanOrEqual(21);
  });

  it('确认创建 → 消费 → pending 清空；重复消费被拒', () => {
    const s = useOpsAgentStore.getState();
    const c = s.createConfirmation({
      operationId: 'op-1',
      toolName: 'delete_schedule',
      args: { id: 'sch-1' },
      impact: '删除排期',
      preview: '测试排期',
      danger: true,
    });
    expect(useOpsAgentStore.getState().pendingConfirmationId).toBe(c.confirmationId);
    s.setConfirmationStatus(c.confirmationId, 'executed');
    expect(useOpsAgentStore.getState().pendingConfirmationId).toBeNull();
    // 服务层对已消费确认的防护在服务用例中覆盖
  });

  it('过期确认：超过 TTL 自动失效', () => {
    vi.useFakeTimers();
    const s = useOpsAgentStore.getState();
    const c = s.createConfirmation({
      operationId: 'op-2',
      toolName: 'create_schedules',
      args: { drafts: [] },
      impact: 'x',
      preview: 'y',
      danger: false,
    });
    vi.advanceTimersByTime(CONFIRM_TTL_MS + 1000);
    useOpsAgentStore.getState().expireStaleConfirmations();
    expect(useOpsAgentStore.getState().confirmations[c.confirmationId].status).toBe('expired');
    vi.useRealTimers();
  });

  it('幂等缓存：同 operationId 命中首次结果', () => {
    const s = useOpsAgentStore.getState();
    expect(s.getIdempotentResult('op-9')).toBeUndefined();
    s.recordIdempotentResult({ operationId: 'op-9', toolName: 'create_schedules', summary: '已写入 2 条', ok: true });
    const hit = s.getIdempotentResult('op-9');
    expect(hit?.summary).toBe('已写入 2 条');
  });

  it('审计追加且保留上限内', () => {
    const s = useOpsAgentStore.getState();
    s.addAudit({ requestId: 'r1', operationId: 'op-1', tool: 'delete_schedule', argsDigest: '{}', startedAt: Date.now() });
    const audit = useOpsAgentStore.getState().audit;
    expect(audit).toHaveLength(1);
    expect(audit[0].sessionId).toBe(useOpsAgentStore.getState().sessionId);
  });

  it('持久化（防抖 300ms）写入 bridge.store，hydrate 恢复消息', async () => {
    vi.useFakeTimers();
    const s = useOpsAgentStore.getState();
    s.appendMessage({ role: 'user', text: '持久化测试' });
    vi.advanceTimersByTime(400);
    await vi.runAllTimersAsync();
    expect(memStore().has('dtc-dms:agentSession')).toBe(true);
    vi.useRealTimers();

    // 新实例 hydrate：模拟重启后恢复
    useOpsAgentStore.setState({ messages: [], hydrated: false });
    await useOpsAgentStore.getState().hydrate();
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.text === '持久化测试')).toBe(true);
  });
});

/* ------------------------------ 服务层：LLM 循环 ------------------------------ */

describe('runAgentTurn（JSON 指令协议）', () => {
  it('纯回复（无 tool）直接结束', async () => {
    chatMock.mockResolvedValueOnce({ text: JSON.stringify({ reply: '你好，我是运营助手。' }), finishReason: 'stop' });
    const ok = await runAgentTurn('你好');
    expect(ok).toBe(true);
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[0].text).toBe('你好');
    expect(msgs[1].text).toBe('你好，我是运营助手。');
    expect(useOpsAgentStore.getState().phase).toBe('succeeded');
  });

  it('非 JSON 输出降级为纯文本回复', async () => {
    chatMock.mockResolvedValueOnce({ text: '这个问题需要你先补充门店类型。', finishReason: 'stop' });
    await runAgentTurn('帮我写篇文案');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[1].text).toContain('补充门店类型');
    expect(useOpsAgentStore.getState().phase).toBe('succeeded');
  });

  it('只读工具闭环：查询 → 结果回注 → 总结，数值来自工具返回', async () => {
    useOnlineOpsStore.setState({
      items: [seedItem({ id: 'a', title: '开口视频', status: 'Planned' })],
    });
    chatMock
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '查一下', tool: { name: 'get_schedule_items', args: { keyword: '开口' } } }),
        finishReason: 'stop',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '找到 1 条排期：《开口视频》' }),
        finishReason: 'stop',
      });
    await runAgentTurn('有哪些开口视频的排期？');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.role === 'tool')).toBe(true);
    const toolMsg = msgs.find((m) => m.role === 'tool')!;
    expect(toolMsg.text).toContain('开口视频');
    expect(msgs[msgs.length - 1].text).toContain('1 条');
    expect(chatMock).toHaveBeenCalledTimes(2);
    // 第二次请求的上下文里包含工具结果
    const secondCallArg = chatMock.mock.calls[1][0] as { role: string; content: string }[];
    expect(secondCallArg.some((m) => m.content.includes('工具结果'))).toBe(true);
  });

  it('schema 拒绝回传纠错：非法参数被拒且无副作用', async () => {
    chatMock
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '', tool: { name: 'get_schedule_items', args: { platform: 'Douyin' } } }),
        finishReason: 'stop',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '抱歉，我搞错了平台名。' }),
        finishReason: 'stop',
      });
    await runAgentTurn('查抖音');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.role === 'tool' && m.text.includes('校验拒绝'))).toBe(true);
    expect(msgs[msgs.length - 1].text).toContain('搞错');
    // 纠错信息进入模型上下文
    const secondCallArg = chatMock.mock.calls[1][0] as { role: string; content: string }[];
    expect(secondCallArg.some((m) => m.content.includes('工具调用被拒绝'))).toBe(true);
  });

  it('LLM 报错 → 错误卡 + failed，可重试', async () => {
    chatMock.mockRejectedValueOnce(new Error('网络超时'));
    await runAgentTurn('查数据');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[msgs.length - 1].card?.kind).toBe('error');
    expect((msgs[msgs.length - 1].card as { canRetry: boolean }).canRetry).toBe(true);
    expect(useOpsAgentStore.getState().phase).toBe('failed');
    expect(useOpsAgentStore.getState().lastUserText).toBe('查数据');
  });

  it('执行中禁止并发发问', async () => {
    chatMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ text: JSON.stringify({ reply: 'ok' }), finishReason: 'stop' }), 50))
    );
    const first = runAgentTurn('第一问');
    await new Promise((r) => setTimeout(r, 5));
    const second = await runAgentTurn('第二问');
    expect(second).toBe(false);
    await first;
  });
});

describe('写操作确认闭环（FR-A6.3/6.4）', () => {
  it('写操作挂起等待确认：出确认卡，不直接执行', async () => {
    chatMock.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: '好的，我将新增一条排期。',
        tool: { name: 'create_schedules', args: { drafts: [{ date: '2026-02-01', platform: 'TikTok', title: '新品视频', type: 'Video' }] } },
      }),
      finishReason: 'stop',
    });
    await runAgentTurn('帮我在2月1日加一条抖音排期');
    expect(useOpsAgentStore.getState().phase).toBe('awaiting-confirm');
    expect(useOnlineOpsStore.getState().items).toHaveLength(0); // 未执行
    const pendingId = useOpsAgentStore.getState().pendingConfirmationId!;
    expect(pendingId).toBeTruthy();
    const conf = useOpsAgentStore.getState().confirmations[pendingId];
    expect(conf.toolName).toBe('create_schedules');
    expect(conf.status).toBe('pending');
  });

  it('确认执行 → 写入成功 + 回执 + 审计；重复确认被幂等防护拦截', async () => {
    chatMock.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: '准备新增。',
        tool: { name: 'create_schedules', args: { drafts: [{ date: '2026-02-01', platform: 'TikTok', title: '新品视频', type: 'Video' }] } },
      }),
      finishReason: 'stop',
    });
    await runAgentTurn('加排期');
    const confId = useOpsAgentStore.getState().pendingConfirmationId!;
    await confirmAgentWrite(confId);

    const s = useOpsAgentStore.getState();
    expect(useOnlineOpsStore.getState().items).toHaveLength(1);
    expect(s.confirmations[confId].status).toBe('executed');
    expect(s.phase).toBe('succeeded');
    expect(s.audit.length).toBeGreaterThanOrEqual(2);
    // 首条为开始记录，末条为结果记录（含 ok / entities）
    const lastAudit = s.audit[s.audit.length - 1];
    expect(lastAudit.ok).toBe(true);
    expect(lastAudit.entities?.[0].type).toBe('schedule');
    const receipt = s.messages[s.messages.length - 1];
    expect(receipt.text).toContain('已新增');

    // 重复确认：一次性确认已被消费 → 拒绝不执行
    await confirmAgentWrite(confId);
    expect(useOnlineOpsStore.getState().items).toHaveLength(1);
    const note = useOpsAgentStore.getState().messages.find((m) => m.text.includes('未重复执行'));
    expect(note).toBeTruthy();
  });

  it('确认时实体版本变化 → 确认失效（CONFIRM_STALE）', async () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    chatMock.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: '准备删除。',
        tool: { name: 'delete_schedule', args: { id: 'sch-1' } },
      }),
      finishReason: 'stop',
    });
    await runAgentTurn('删除这条排期');
    const confId = useOpsAgentStore.getState().pendingConfirmationId!;
    // 确认前实体被修改 → 指纹变化
    useOnlineOpsStore.getState().updateItem('sch-1', { title: '被人改了' });
    await confirmAgentWrite(confId);
    const s = useOpsAgentStore.getState();
    expect(s.confirmations[confId].status).toBe('expired');
    expect(useOnlineOpsStore.getState().items).toHaveLength(1); // 未删除
    expect(s.audit.some((a) => a.errorCode === 'CONFIRM_STALE')).toBe(true);
    expect(s.messages.some((m) => m.text.includes('确认已失效'))).toBe(true);
  });

  it('取消确认：不执行写入', async () => {
    chatMock.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: '准备新增。',
        tool: { name: 'create_schedules', args: { drafts: [{ date: '2026-02-01', platform: 'TikTok', title: 'x', type: 'Video' }] } },
      }),
      finishReason: 'stop',
    });
    await runAgentTurn('加排期');
    const confId = useOpsAgentStore.getState().pendingConfirmationId!;
    cancelAgentWrite(confId);
    const s = useOpsAgentStore.getState();
    expect(s.confirmations[confId].status).toBe('cancelled');
    expect(useOnlineOpsStore.getState().items).toHaveLength(0);
    expect(s.audit.some((a) => a.errorCode === 'USER_CANCELLED')).toBe(true);
    expect(s.phase).toBe('cancelled');
  });
});

describe('停止语义（FR-A6.6）', () => {
  it('awaiting-confirm 阶段停止 = 尚未提交，取消确认', async () => {
    chatMock.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: '准备新增。',
        tool: { name: 'create_schedules', args: { drafts: [{ date: '2026-02-01', platform: 'TikTok', title: 'x', type: 'Video' }] } },
      }),
      finishReason: 'stop',
    });
    await runAgentTurn('加排期');
    await stopAgentTurn();
    const s = useOpsAgentStore.getState();
    expect(useOnlineOpsStore.getState().items).toHaveLength(0);
    expect(s.messages.some((m) => m.text.includes('已取消'))).toBe(true);
  });

  it('思考中停止：中止请求且无写入', async () => {
    chatMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ text: JSON.stringify({ reply: 'late' }), finishReason: 'stop' }), 200))
    );
    const turn = runAgentTurn('慢慢想');
    await new Promise((r) => setTimeout(r, 10));
    await stopAgentTurn();
    await turn;
    const s = useOpsAgentStore.getState();
    expect(s.messages.some((m) => m.text.includes('未提交任何写入'))).toBe(true);
    // 迟到的模型回复不得写入消息流
    expect(s.messages.some((m) => m.text === 'late')).toBe(false);
    expect(['cancelled', 'idle']).toContain(s.phase);
  });
});

describe('输入闸门（§5.5 并发控制）', () => {
  it('执行中相位不允许新输入；终态允许', () => {
    for (const p of ACTIVE_PHASES) {
      expect(canAcceptInput(p)).toBe(false);
    }
    expect(canAcceptInput('idle')).toBe(true);
    expect(canAcceptInput('succeeded')).toBe(true);
    expect(canAcceptInput('failed')).toBe(true);
    expect(canAcceptInput('awaiting-confirm')).toBe(true);
  });
});
