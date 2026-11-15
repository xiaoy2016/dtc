/**
 * 运营 Agent 会话 store / 编排服务单测（T8 · FR-A6/FR-A7）
 * 覆盖：消息流与轮次裁剪、确认生命周期与过期、幂等重放、审计、
 * 持久化与恢复、LLM 循环（只读闭环 / schema 拒绝纠错 / 已下线工具意图拒绝 /
 * 确认状态机（合成载体）/ 停止语义）。
 *
 * 【确认流载体用例随 T-AC-007 获客写工具组重建】——v0.4 T-DL-001 运营写工具组
 * 下线后，确认状态机/幂等/审计改用合成载体覆盖；依赖运营工具（create_schedules /
 * delete_schedule）的挂起确认与 CONFIRM_STALE 版本失效用例随 T-AC-007 恢复。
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
import { bridge } from '@/lib/bridge';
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
import { memStore, resetMemStore } from './helpers/env';

const chatMock = vi.mocked(chat);

beforeEach(() => {
  vi.clearAllMocks();
  resetMemStore();
  // resetSession 已委托 newConversation（仅终止态允许），先归位相位保证用例间隔离
  useOpsAgentStore.setState({ phase: 'idle', activeSignalId: null });
  useOpsAgentStore.getState().resetSession();
  useOpsAgentStore.setState({ hydrated: true, idempotency: {}, audit: [], conversations: [] });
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
      toolName: 'synthetic_write_tool',
      args: { id: 'x' },
      impact: '测试写入',
      preview: 'x',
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
      toolName: 'synthetic_write_tool',
      args: {},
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
    s.recordIdempotentResult({ operationId: 'op-9', toolName: 'synthetic_write_tool', summary: '已写入 2 条', ok: true });
    const hit = s.getIdempotentResult('op-9');
    expect(hit?.summary).toBe('已写入 2 条');
  });

  it('审计追加且保留上限内', () => {
    const s = useOpsAgentStore.getState();
    s.addAudit({ requestId: 'r1', operationId: 'op-1', tool: 'synthetic_write_tool', argsDigest: '{}', startedAt: Date.now() });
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
    expect(memStore().has('dtc-dms:agentConversations')).toBe(true);
    vi.useRealTimers();

    // 新实例 hydrate：模拟重启后恢复
    useOpsAgentStore.setState({ messages: [], hydrated: false });
    await useOpsAgentStore.getState().hydrate();
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.text === '持久化测试')).toBe(true);
  });
});

/* ------------------------------ 多会话（T-AC-008） ------------------------------ */

describe('多会话（T-AC-008 新建/切换/迁移）', () => {
  it('新建会话：旧会话保留在列表，可切回并恢复消息与确认卡', () => {
    const s = useOpsAgentStore.getState();
    s.appendMessage({ role: 'user', text: '第一问：帮我查一下现在的线索' });
    s.appendMessage({ role: 'agent', text: '有 3 条线索。' });
    const c = s.createConfirmation({
      operationId: 'op-c1',
      toolName: 'synthetic_write_tool',
      args: {},
      impact: '测试写入',
      preview: 'x',
      danger: true,
    });
    const oldId = useOpsAgentStore.getState().sessionId;
    const oldTitle = useOpsAgentStore.getState().title;
    expect(oldTitle).toBe('第一问：帮我查一下现在的线索'); // 首条用户消息前 20 字

    expect(useOpsAgentStore.getState().newConversation()).toBe(true);
    const s2 = useOpsAgentStore.getState();
    expect(s2.messages).toHaveLength(0);
    expect(s2.sessionId).not.toBe(oldId);
    expect(s2.pendingConfirmationId).toBeNull();
    expect(s2.conversations).toHaveLength(1);
    expect(s2.conversations[0].sessionId).toBe(oldId);

    // 切回旧会话：消息/确认卡/标题恢复
    s2.switchConversation(oldId);
    const s3 = useOpsAgentStore.getState();
    expect(s3.sessionId).toBe(oldId);
    expect(s3.messages).toHaveLength(2);
    expect(s3.messages[0].text).toContain('第一问');
    expect(s3.confirmations[c.confirmationId].danger).toBe(true);
    expect(s3.title).toBe(oldTitle);
  });

  it('ACTIVE_PHASES 期间禁止切换与新建会话；终态恢复', () => {
    const s = useOpsAgentStore.getState();
    s.appendMessage({ role: 'user', text: '会话 A 的内容' });
    const idA = useOpsAgentStore.getState().sessionId;
    useOpsAgentStore.getState().newConversation();
    const idB = useOpsAgentStore.getState().sessionId;
    expect(idB).not.toBe(idA);

    useOpsAgentStore.setState({ phase: 'executing' });
    expect(useOpsAgentStore.getState().switchConversation(idA)).toBeUndefined();
    expect(useOpsAgentStore.getState().sessionId).toBe(idB);
    expect(useOpsAgentStore.getState().newConversation()).toBe(false);
    expect(useOpsAgentStore.getState().sessionId).toBe(idB);

    useOpsAgentStore.setState({ phase: 'idle' });
    useOpsAgentStore.getState().switchConversation(idA);
    expect(useOpsAgentStore.getState().sessionId).toBe(idA);
    expect(useOpsAgentStore.getState().messages.some((m) => m.text === '会话 A 的内容')).toBe(true);
  });

  it('旧持久化 key（agentSession）自动迁移为 conversations[0]，pending 确认作废', async () => {
    // bridge 内部 memory Map 不随 resetMemStore 清空，先显式移除新 key 才能走到降级迁移分支
    await bridge.store.remove('dtc-dms:agentConversations');
    await bridge.store.set('dtc-dms:agentSession', {
      sessionId: 'sess_legacy',
      messages: [{ id: 'm1', role: 'user', text: '旧会话消息', at: Date.now() }],
      confirmations: {
        conf1: {
          confirmationId: 'conf1',
          operationId: 'op-legacy',
          toolName: 'synthetic_write_tool',
          args: {},
          impact: 'i',
          preview: 'p',
          danger: false,
          createdAt: Date.now(),
          status: 'pending',
        },
      },
    });
    useOpsAgentStore.setState({ hydrated: false, conversations: [], messages: [] });
    await useOpsAgentStore.getState().hydrate();
    const s = useOpsAgentStore.getState();
    expect(s.conversations).toHaveLength(1);
    expect(s.conversations[0].sessionId).toBe('sess_legacy');
    expect(s.activeSessionId).toBe('sess_legacy');
    expect(s.messages[0].text).toBe('旧会话消息');
    expect(s.conversations[0].confirmations.conf1.status).toBe('expired');
    expect(s.pendingConfirmationId).toBeNull();
  });

  it('appendMessage / 审计落在 active 会话并同步 conversations', () => {
    const s = useOpsAgentStore.getState();
    s.appendMessage({ role: 'user', text: '归属测试' });
    const after = useOpsAgentStore.getState();
    expect(after.conversations).toHaveLength(1);
    expect(after.conversations[0].sessionId).toBe(after.activeSessionId);
    expect(after.conversations[0].messages[0].text).toBe('归属测试');

    after.newConversation();
    useOpsAgentStore.getState().appendMessage({ role: 'user', text: '第二会话内容' });
    const s2 = useOpsAgentStore.getState();
    expect(s2.conversations).toHaveLength(2);
    const active = s2.conversations.find((c) => c.sessionId === s2.activeSessionId)!;
    const old = s2.conversations.find((c) => c.sessionId !== s2.activeSessionId)!;
    expect(active.messages).toHaveLength(1);
    expect(active.messages[0].text).toBe('第二会话内容');
    expect(old.messages.some((m) => m.text === '第二会话内容')).toBe(false);

    // 审计 sessionId 取 activeSessionId
    s2.addAudit({ requestId: 'r-conv', operationId: 'op-x', tool: 'synthetic_write_tool', argsDigest: '{}', startedAt: Date.now() });
    const audit = useOpsAgentStore.getState().audit;
    expect(audit[audit.length - 1].sessionId).toBe(useOpsAgentStore.getState().activeSessionId);
  });

  it('会话列表上限 10：超出按 updatedAt 淘汰最旧', () => {
    for (let i = 0; i < 12; i++) {
      useOpsAgentStore.getState().appendMessage({ role: 'user', text: `会话 ${i} 的开场` });
      useOpsAgentStore.getState().newConversation();
    }
    const s = useOpsAgentStore.getState();
    expect(s.conversations).toHaveLength(10);
    expect(s.conversations.some((c) => c.title === '会话 0 的开场')).toBe(false);
    expect(s.conversations.some((c) => c.title === '会话 1 的开场')).toBe(false);
    expect(s.conversations.some((c) => c.title === '会话 2 的开场')).toBe(true);
    expect(s.conversations.some((c) => c.title === '会话 11 的开场')).toBe(true);
  });
});

/* ------------------------------ 服务层：LLM 循环 ------------------------------ */

describe('runAgentTurn（JSON 指令协议）', () => {
  it('纯回复（无 tool）直接结束', async () => {
    chatMock.mockResolvedValueOnce({ text: JSON.stringify({ reply: '你好，我是获客助手。' }), finishReason: 'stop' });
    const ok = await runAgentTurn('你好');
    expect(ok).toBe(true);
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[0].text).toBe('你好');
    expect(msgs[1].text).toBe('你好，我是获客助手。');
    expect(useOpsAgentStore.getState().phase).toBe('succeeded');
  });

  it('非 JSON 输出降级为纯文本回复', async () => {
    chatMock.mockResolvedValueOnce({ text: '这个问题需要你先补充门店类型。', finishReason: 'stop' });
    await runAgentTurn('帮我看看线索');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs[1].text).toContain('补充门店类型');
    expect(useOpsAgentStore.getState().phase).toBe('succeeded');
  });

  it('只读工具闭环：查询 → 结果回注 → 总结，数值来自工具返回', async () => {
    vi.spyOn(bridge.lead, 'list').mockResolvedValue([
      {
        id: 'l-1',
        name: '美容院张姐',
        phone: '13800000000',
        demand: '拓客需求',
        source: 'comment',
        status: 'New',
        grade: 'A',
        createdAt: '2026-11-15',
      },
    ] as never);
    chatMock
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '查一下', tool: { name: 'get_leads', args: { keyword: '美容' } } }),
        finishReason: 'stop',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '找到 1 条线索：美容院张姐' }),
        finishReason: 'stop',
      });
    await runAgentTurn('有没有美容相关的线索？');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.role === 'tool')).toBe(true);
    const toolMsg = msgs.find((m) => m.role === 'tool')!;
    expect(toolMsg.text).toContain('美容院张姐');
    expect(msgs[msgs.length - 1].text).toContain('1 条');
    expect(chatMock).toHaveBeenCalledTimes(2);
    // 第二次请求的上下文里包含工具结果
    const secondCallArg = chatMock.mock.calls[1][0] as { role: string; content: string }[];
    expect(secondCallArg.some((m) => m.content.includes('工具结果'))).toBe(true);
  });

  it('schema 拒绝回传纠错：非法参数被拒且无副作用', async () => {
    chatMock
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '', tool: { name: 'get_leads', args: { keyword: 123 } } }),
        finishReason: 'stop',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '抱歉，我搞错了参数类型。' }),
        finishReason: 'stop',
      });
    await runAgentTurn('查线索');
    const msgs = useOpsAgentStore.getState().messages;
    expect(msgs.some((m) => m.role === 'tool' && m.text.includes('校验拒绝'))).toBe(true);
    expect(msgs[msgs.length - 1].text).toContain('搞错');
    // 纠错信息进入模型上下文
    const secondCallArg = chatMock.mock.calls[1][0] as { role: string; content: string }[];
    expect(secondCallArg.some((m) => m.content.includes('工具调用被拒绝'))).toBe(true);
  });

  it('已下线/未注册写工具意图被拒：校验拒绝回执，不产生确认卡（意图封闭性）', async () => {
    chatMock
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: '准备新增排期。',
          tool: { name: 'create_schedules', args: { drafts: [{ date: '2026-02-01', platform: 'TikTok', title: 'x', type: 'Video' }] } },
        }),
        finishReason: 'stop',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ reply: '该能力暂未开通。' }),
        finishReason: 'stop',
      });
    await runAgentTurn('帮我在2月1日加一条抖音排期');
    const s = useOpsAgentStore.getState();
    expect(s.messages.some((m) => m.role === 'tool' && m.text.includes('校验拒绝'))).toBe(true);
    expect(s.pendingConfirmationId).toBeNull();
    expect(s.phase).toBe('succeeded');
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

describe('写操作确认闭环（FR-A6.3/6.4 · 合成载体，T-AC-007 重建获客写工具后恢复业务载体）', () => {
  it('确认执行（合成载体）：写工具组为空 → UNKNOWN_TOOL 错误卡 + 审计 + 一次性确认消费', async () => {
    const s = useOpsAgentStore.getState();
    const c = s.createConfirmation({
      operationId: 'op-1',
      toolName: 'synthetic_write_tool',
      args: { id: 'x' },
      impact: '测试写入',
      preview: 'x',
      danger: false,
    });
    await confirmAgentWrite(c.confirmationId);
    const s2 = useOpsAgentStore.getState();
    expect(s2.confirmations[c.confirmationId].status).toBe('executed');
    expect(s2.messages.some((m) => m.card?.kind === 'error')).toBe(true);
    expect(s2.audit.some((a) => a.ok === false)).toBe(true);

    // 重复确认：一次性确认已被消费 → 拒绝不执行（幂等防护）
    await confirmAgentWrite(c.confirmationId);
    expect(useOpsAgentStore.getState().messages.some((m) => m.text.includes('未重复执行'))).toBe(true);
  });

  it('取消确认：不执行写入，落 USER_CANCELLED 审计', async () => {
    const s = useOpsAgentStore.getState();
    const c = s.createConfirmation({
      operationId: 'op-2',
      toolName: 'synthetic_write_tool',
      args: {},
      impact: 'x',
      preview: 'y',
      danger: false,
    });
    cancelAgentWrite(c.confirmationId);
    const s2 = useOpsAgentStore.getState();
    expect(s2.confirmations[c.confirmationId].status).toBe('cancelled');
    expect(s2.audit.some((a) => a.errorCode === 'USER_CANCELLED')).toBe(true);
    expect(s2.phase).toBe('cancelled');
  });
});

describe('停止语义（FR-A6.6）', () => {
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
