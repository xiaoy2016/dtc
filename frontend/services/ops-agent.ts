/**
 * 运营 Agent 编排服务（v0.3 M3 · T4/T5/T6，FR-A1~A7）
 *
 * JSON 指令协议（设计 §6 D2）：
 *   模型输出严格 JSON { "reply": "…", "tool": { "name": "…", "args": {} } }
 *   解析 tool → schema 校验 → 执行 → 结果序列化回 messages → 再调模型；
 *   直到输出无 tool 的纯回复（上限 5 轮防失控）。
 *
 * 防幻觉铁律（FR-A5）：system prompt 强约束「不得虚构未查询到的数据」，
 * 一切数据类回答的数值必须来自工具返回值填充。
 *
 * 停止语义（FR-A6.6）四态：尚未提交 / 执行中 / 已提交待回执 / 已完成。
 */
import { chat, abortChat } from './llm';
import { extractJson } from '@/lib/utils';
import { uid } from '@/lib/utils';
import { useOpsAgentStore, type AgentCard, type AgentMessage } from '@/store/ops-agent';
import {
  ALL_TOOLS,
  validateToolCall,
  executeReadTool,
  executeWriteTool,
  checkEntityFreshness,
  buildConfirmationPreview,
  type WriteToolOutcome,
} from './ops-agent-tools';
import {
  useOnlineOpsStore,
  selectWeekMetrics,
  calcWeekOverWeekDelta,
  selectOverdue,
  todayStr,
} from '@/store/online-ops';
import { selectOpsTickets, selectTodayTickets, isTicketDone } from '@/store/ops-tickets';
import { useTicketsStore } from '@/store/tickets';
import { useSettingsStore } from '@/store/settings';

const MAX_ROUNDS = 5;
const LLM_TIMEOUT_MS = 60_000; // NFR：LLM 请求超时 60s

export interface AgentNavigateTarget {
  view: 'calendar' | 'tickets' | 'review';
  focusScheduleId?: string;
}

type NavigateHandler = (target: AgentNavigateTarget) => void;

/** UI 注册导航回调（OpsAgentPanel 挂载时设置） */
let navigateHandler: NavigateHandler | null = null;
export function setAgentNavigateHandler(fn: NavigateHandler | null) {
  navigateHandler = fn;
}

/* ------------------------------ 上下文注入（§5.5） ------------------------------ */

/** 运营快照摘要：每轮动态注入（精选指标与待办计数，非全量 dump） */
function buildSnapshot(): string {
  const store = useOnlineOpsStore.getState();
  const tickets = selectOpsTickets(useTicketsStore.getState().items);
  const week = selectWeekMetrics(store.items);
  const delta = calcWeekOverWeekDelta(store.items);
  const today = todayStr();
  const todayTickets = tickets.filter((t) => t.dueDate === today && !isTicketDone(t.status));
  const s = useSettingsStore.getState().settings;
  return JSON.stringify({
    today,
    weekMetrics: week,
    weekOverWeekDelta: delta.delta,
    todayTicketCount: todayTickets.length,
    openTicketCount: tickets.filter((t) => !isTicketDone(t.status)).length,
    overdueScheduleCount: selectOverdue(store.items).length,
    scheduleTotal: store.items.length,
    aiConfigured: Boolean(s.apiKeyConfigured),
    industry: s.industry || '未设置',
  });
}

function toolCatalog(): string {
  return ALL_TOOLS.map((t) => `- ${t.name}（${t.kind === 'read' ? '只读' : t.confirm === 'none' ? '直接执行' : '需确认'}）：${t.description}`).join('\n');
}

function buildSystemPrompt(): string {
  const industry = useSettingsStore.getState().settings.industry || '通用行业';
  return `你是「智客 DTC」的运营助手，服务对象是 ${industry} 门店的运营者。你负责线上运营的数据问答与任务执行。

## 铁律
1. 防幻觉：不得虚构未查询到的数据。一切数据类回答（指标、排期、工单、线索数值）必须来自工具返回值，无数据时明确说明「未查到数据」，不得编造指标或来源。
2. 能力边界（这些你做不到，用户要求时说明原因并引导）：不能直接发布内容（发布走投放中心人工审批）、不能修改系统设置或 API Key、不能替客户发消息/自动回复、不能启停获客自动化（mining/B2B 巡航）、不能修改业务工单（非运营工单）的业务数据。
3. 输出协议：严格输出 JSON，不要任何多余文字：
{"reply": "给用户看的话", "tool": {"name": "工具名", "args": {}}}
- 需要查询或执行操作时输出 tool；纯聊天/已拿到结果做总结时省略 tool 字段。
- reply 写人话：结论先行，简明扼要；引用数据时标注时间范围。
4. 多步任务：先规划（哪些只读查询、哪些写操作），模糊意图不得直接转批量写入；批量任务逐条列出步骤。

## 可用工具
${toolCatalog()}

## 当前运营快照（${todayStr()}，仅供参考概览；明细与精确数值必须调用工具查询）
${buildSnapshot()}`;
}

/* ------------------------------ LLM 消息装配 ------------------------------ */

function toLlmMessages(messages: AgentMessage[], system: string) {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'agent') out.push({ role: 'assistant', content: m.raw ?? JSON.stringify({ reply: m.text }) });
    else if (m.role === 'tool') out.push({ role: 'user', content: `[工具结果]\n${m.text}` });
    else if (m.role === 'note') out.push({ role: 'user', content: `[上下文] ${m.text}` });
  }
  return [{ role: 'system' as const, content: system }, ...out];
}

interface AgentProtocol {
  reply?: string;
  tool?: { name?: unknown; args?: unknown };
}

/** 解析模型输出：JSON 协议优先，非 JSON 降级为纯文本回复 */
function parseModelOutput(raw: string): { protocol: AgentProtocol; isJson: boolean } {
  try {
    const parsed = extractJson<AgentProtocol>(raw);
    if (parsed && (typeof parsed.reply === 'string' || parsed.tool)) {
      return { protocol: parsed, isJson: true };
    }
  } catch {
    /* 降级 */
  }
  // 容错：极少数模型直接省略 JSON 包裹
  const trimmed = raw.trim();
  if (trimmed) return { protocol: { reply: trimmed }, isJson: false };
  return { protocol: { reply: '' }, isJson: false };
}

/* ------------------------------ 卡片派生（FR-A1） ------------------------------ */

function fmtDelta(v: number | null): string | undefined {
  if (v === null || v === undefined) return '—';
  return `${v > 0 ? '+' : ''}${v}%`;
}

function deriveCard(toolName: string, result: { ok: boolean; data?: unknown }): AgentCard | undefined {
  if (!result.ok) return undefined;
  const data = result.data as Record<string, unknown> | null | undefined;
  if (!data || typeof data !== 'object') return undefined;
  if (toolName === 'get_ops_overview') {
    const week = data.week as Record<string, number>;
    const delta = data.delta as Record<string, number | null>;
    return {
      kind: 'data',
      title: '本周运营数据',
      rows: [
        { label: '已发布', value: String(week.published) },
        { label: '待发布', value: String(week.planned - week.published) },
        { label: '曝光', value: String(week.exposure), delta: fmtDelta(delta.exposure) },
        { label: '点击', value: String(week.clicks), delta: fmtDelta(delta.clicks) },
        { label: '留资', value: String(week.leads), delta: fmtDelta(delta.leads) },
        { label: '今日待办', value: String(data.todayTicketCount) },
        { label: '逾期排期', value: String(data.overdueScheduleCount) },
      ],
    };
  }
  if (toolName === 'get_schedule_items' && Array.isArray(data.items)) {
    const items = (data.items as Record<string, unknown>[]).slice(0, 10);
    if (!items.length) return undefined;
    return {
      kind: 'schedules',
      title: `排期（${data.count} 条${items.length < (data.count as number) ? '，展示前 10 条' : ''}）`,
      items: items.map((i) => ({
        id: String(i.id),
        date: String(i.date),
        platform: String(i.platform),
        title: String(i.title),
        status: String(i.status),
        time: i.time ? String(i.time) : undefined,
      })),
    };
  }
  if (toolName === 'get_ops_plan' && data.theme) {
    const pps = (data.platformPlans ?? []) as Array<Record<string, unknown>>;
    return {
      kind: 'plan',
      theme: String(data.theme),
      description: String(data.themeDescription ?? ''),
      topics: pps.flatMap((pp) =>
        ((pp.topics ?? []) as Array<Record<string, unknown>>).map((t) => ({
          platform: String(pp.platform),
          title: String(t.title),
          time: t.suggestedTime ? String(t.suggestedTime) : undefined,
        }))
      ),
    };
  }
  return undefined;
}

/* ------------------------------ 主循环 ------------------------------ */

function signalId(): string {
  return `agent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 终止本轮：设置终态相位并清理进行中标记 */
function finishTurn(phase: Parameters<ReturnType<typeof useOpsAgentStore.getState>['setPhase']>[0]) {
  const store = useOpsAgentStore.getState();
  store.setActiveSignalId(null);
  store.setPhase(phase);
  store.persist();
}

/**
 * 用户发起新一轮对话。
 * @returns 是否成功启动（执行中禁止并发发问）
 */
export async function runAgentTurn(text: string): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const store = useOpsAgentStore.getState();
  if (store.activeSignalId) return false; // 执行中禁止并发发问（§5.5）

  await store.hydrate();
  const sid = signalId();
  store.setActiveSignalId(sid);
  store.setLastUserText(trimmed);
  store.setPhase('understanding');
  store.appendMessage({ role: 'user', text: trimmed });

  const requestMessages = toLlmMessages(useOpsAgentStore.getState().messages, buildSystemPrompt());

  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (useOpsAgentStore.getState().activeSignalId !== sid) return true; // 已被停止
    try {
      const res = await chat(requestMessages, {
        signalId: sid,
        temperature: 0.4,
        timeoutMs: LLM_TIMEOUT_MS,
      });
      const current = useOpsAgentStore.getState();
      if (current.activeSignalId !== sid) return true;

      const { protocol, isJson } = parseModelOutput(res.text);
      const reply = typeof protocol.reply === 'string' ? protocol.reply : '';
      const toolIntent = protocol.tool && typeof protocol.tool === 'object' ? protocol.tool : null;

      /* ---------- 纯回复：本轮结束 ---------- */
      if (!toolIntent || !toolIntent.name) {
        current.appendMessage({
          role: 'agent',
          text: reply || '（模型未返回内容）',
          raw: res.text,
        });
        finishTurn('succeeded');
        return true;
      }

      /* ---------- 工具意图：schema 校验（FR-A6.1） ---------- */
      current.setPhase('querying');
      const validation = validateToolCall(toolIntent.name, toolIntent.args);
      if (!validation.ok) {
        // 拒绝原因回传模型纠错；拒绝无任何写入
        const errText = `工具调用被拒绝：${validation.errors.join('；')}。请修正后重试，或直接回复用户。`;
        current.appendMessage({ role: 'tool', text: `[工具 ${String(toolIntent.name)} 校验拒绝] ${validation.errors.join('；')}` });
        requestMessages.push({ role: 'assistant', content: res.text });
        requestMessages.push({ role: 'user', content: errText });
        continue;
      }

      const toolName = String(toolIntent.name);
      const toolArgs = (validation.args ?? {}) as Record<string, unknown>;
      const def = ALL_TOOLS.find((t) => t.name === toolName);
      if (!def) {
        // 理论上不可达（validateToolCall 已拒绝未知工具），防御性兜底
        current.appendMessage({ role: 'tool', text: `[未知工具 ${toolName}] 已拒绝` });
        requestMessages.push({ role: 'assistant', content: res.text });
        requestMessages.push({ role: 'user', content: `工具 ${toolName} 不存在，请改用可用工具或直接回复用户。` });
        continue;
      }

      /* ---------- 只读 / navigate：直接执行 ---------- */
      if (def.kind === 'read' || def.confirm === 'none') {
        if (toolName === 'navigate') {
          const view = toolArgs.view as AgentNavigateTarget['view'];
          const focusScheduleId = toolArgs.focusScheduleId as string | undefined;
          navigateHandler?.({ view, focusScheduleId });
          current.appendMessage({
            role: 'tool',
            text: JSON.stringify({ ok: true, navigated: true, view }),
          });
          current.appendMessage({
            role: 'agent',
            text: reply || '已为你切换视图。',
            raw: res.text,
            card: { kind: 'jump', label: `查看${view === 'calendar' ? '日历' : view === 'tickets' ? '工单' : '复盘'}视图`, view, focusScheduleId },
          });
          requestMessages.push({ role: 'assistant', content: res.text });
          requestMessages.push({ role: 'user', content: `[工具结果]\n${JSON.stringify({ ok: true, navigated: true })}` });
          continue;
        }
        const result = await executeReadTool(toolName, toolArgs);
        const cur2 = useOpsAgentStore.getState();
        if (cur2.activeSignalId !== sid) return true;
        cur2.appendMessage({
          role: 'tool',
          text: JSON.stringify(result).slice(0, 6000),
        });
        requestMessages.push({ role: 'assistant', content: res.text });
        requestMessages.push({
          role: 'user',
          content: result.ok
            ? `[工具结果 ${toolName}]\n${JSON.stringify(result.data).slice(0, 6000)}`
            : `[工具失败 ${toolName}] ${result.message ?? '查询失败'}。请向用户如实说明，不要编造数据。`,
        });
        continue;
      }

      /* ---------- 写操作：出确认卡（FR-A6.3），本轮挂起等待用户 ---------- */
      const preview = buildConfirmationPreview(toolName, toolArgs);
      const confirmation = useOpsAgentStore.getState().createConfirmation({
        operationId: uid('op'),
        toolName,
        args: toolArgs,
        entityId: preview.entityId,
        entityVersion: preview.version,
        impact: preview.impact,
        preview: preview.preview,
        danger: preview.danger,
      });
      useOpsAgentStore.getState().appendMessage({
        role: 'agent',
        text: reply || '我准备执行以下写操作，请确认：',
        raw: res.text,
        card: { kind: 'confirm', confirmationId: confirmation.confirmationId },
      });
      finishTurn('awaiting-confirm');
      return true;
    } catch (err) {
      const current = useOpsAgentStore.getState();
      if (current.activeSignalId !== sid) return true; // 已停止，不再记错误
      const message = (err as Error).message || String(err);
      current.appendMessage({
        role: 'agent',
        text: '',
        card: { kind: 'error', message, canRetry: true },
      });
      finishTurn('failed');
      return true;
    }
  }

  // 轮次上限：如实收尾
  useOpsAgentStore.getState().appendMessage({
    role: 'note',
    text: '本轮工具调用已达上限（5 轮），已停止继续执行。请把剩余需求拆成新的提问。',
  });
  finishTurn('failed');
  return true;
}

/* ------------------------------ 确认执行 / 取消（FR-A6.3/6.4/6.5） ------------------------------ */

/**
 * 用户确认执行写操作。
 * - 确认时重新校验实体版本与业务条件（数据变化 → 旧确认失效）
 * - 幂等：重复提交返回首次结果，不重复写入
 * - 全程落审计
 */
export async function confirmAgentWrite(confirmationId: string): Promise<void> {
  const store = useOpsAgentStore.getState();
  store.expireStaleConfirmations();
  const c = store.getConfirmation(confirmationId);
  if (!c) return;
  if (c.status !== 'pending') {
    // 一次性确认已被消费/取消/过期：明确拒绝，不静默执行
    useOpsAgentStore.getState().appendMessage({
      role: 'note',
      text: `该确认已${c.status === 'executed' ? '执行过' : c.status === 'cancelled' ? '被取消' : '失效'}，未重复执行。`,
    });
    return;
  }
  const s2 = useOpsAgentStore.getState();
  s2.setActiveSignalId(null);
  s2.setPhase('executing');

  const audit = s2.addAudit({
    requestId: uid('req'),
    operationId: c.operationId,
    tool: c.toolName,
    argsDigest: JSON.stringify(c.args).slice(0, 300),
    confirmedAt: Date.now(),
    startedAt: Date.now(),
  });

  // 幂等：重复提交返回首次结果
  const prior = s2.getIdempotentResult(c.operationId);
  if (prior) {
    useOpsAgentStore.getState().setConfirmationStatus(confirmationId, 'executed');
    useOpsAgentStore.getState().appendMessage({
      role: 'note',
      text: `该操作已执行过（幂等保护），结果：${prior.summary}`,
    });
    finishTurn('succeeded');
    return;
  }

  // FR-A6.2/6.3：确认时重新校验实体版本与业务条件
  const freshness = checkEntityFreshness(c.toolName, c.args, c.entityVersion ?? '');
  if (!freshness.fresh) {
    useOpsAgentStore.getState().setConfirmationStatus(confirmationId, 'expired');
    useOpsAgentStore.getState().appendMessage({
      role: 'agent',
      text: `确认已失效：${freshness.reason}。数据在你确认前发生了变化，请重新描述需求，我会基于最新数据重新预览。`,
    });
    useOpsAgentStore.getState().addAudit({
      requestId: uid('req'),
      operationId: c.operationId,
      tool: c.toolName,
      argsDigest: JSON.stringify(c.args).slice(0, 300),
      startedAt: Date.now(),
      endedAt: Date.now(),
      ok: false,
      errorCode: 'CONFIRM_STALE',
    });
    finishTurn('failed');
    return;
  }

  try {
    const outcome = await executeWriteTool(c.toolName, c.args, c.operationId);
    const s3 = useOpsAgentStore.getState();
    s3.setConfirmationStatus(confirmationId, 'executed');
    s3.recordIdempotentResult({
      operationId: c.operationId,
      toolName: c.toolName,
      summary: outcome.summary ?? (outcome.ok ? '执行成功' : '执行失败'),
      ok: outcome.ok,
    });
    s3.addAudit({
      requestId: audit.requestId,
      operationId: c.operationId,
      tool: c.toolName,
      argsDigest: audit.argsDigest,
      confirmedAt: audit.confirmedAt,
      startedAt: audit.startedAt,
      endedAt: Date.now(),
      ok: outcome.ok,
      errorCode: outcome.errorCode,
      entities: outcome.entities,
    });

    if (!outcome.ok) {
      s3.appendMessage({
        role: 'agent',
        text: '',
        card: { kind: 'error', message: outcome.message ?? '执行失败', canRetry: false },
      });
      finishTurn('failed');
      return;
    }

    // 回执卡（点击跳转对应视图）
    let card: AgentCard | undefined;
    if (outcome.contentPreview) {
      card = {
        kind: 'content',
        title: outcome.contentPreview.title,
        contentType: outcome.contentPreview.kind,
        text: outcome.contentPreview.text,
        scheduleId: outcome.contentPreview.itemId,
      };
    } else if (outcome.plan) {
      card = {
        kind: 'plan',
        theme: outcome.plan.theme,
        description: outcome.plan.themeDescription,
        topics: outcome.plan.platformPlans.flatMap((pp) =>
          pp.topics.map((t) => ({ platform: pp.platform, title: t.title, time: t.suggestedTime }))
        ),
      };
    } else if (outcome.review) {
      s3.appendMessage({
        role: 'agent',
        text: `**总评**：${outcome.review.summary}\n**亮点**：${outcome.review.highlights.join('；') || '—'}\n**问题**：${outcome.review.problems.join('；') || '—'}\n**下周建议**：${outcome.review.suggestions.map((sg) => `${sg.platform}：${sg.direction}`).join('；') || '—'}`,
      });
      finishTurn('succeeded');
      return;
    }
    const navigableWrite = ['create_schedules', 'update_schedule', 'delete_schedule', 'apply_ops_plan', 'record_metrics', 'create_ops_ticket'];
    s3.appendMessage({
      role: 'agent',
      text: `✅ ${outcome.summary ?? '执行成功'}`,
      card:
        card ??
        (navigableWrite.includes(c.toolName)
          ? { kind: 'receipt', text: outcome.summary ?? '已完成', view: 'calendar' }
          : undefined),
    });
    finishTurn('succeeded');
  } catch (err) {
    const s3 = useOpsAgentStore.getState();
    s3.setConfirmationStatus(confirmationId, 'executed');
    s3.addAudit({
      requestId: audit.requestId,
      operationId: c.operationId,
      tool: c.toolName,
      argsDigest: audit.argsDigest,
      confirmedAt: audit.confirmedAt,
      startedAt: audit.startedAt,
      endedAt: Date.now(),
      ok: false,
      errorCode: 'EXEC_ERROR',
      entities: outcome_entities_of(c.toolName, c.args),
    });
    s3.appendMessage({
      role: 'agent',
      text: '',
      card: { kind: 'error', message: (err as Error).message, canRetry: true },
    });
    finishTurn('failed');
  }
}

function outcome_entities_of(toolName: string, args: Record<string, unknown>) {
  const map: Record<string, string> = {
    update_schedule: 'schedule',
    delete_schedule: 'schedule',
    generate_content: 'schedule',
    record_metrics: 'schedule',
    advance_ops_ticket: 'ticket',
  };
  const idKey = map[toolName] === 'ticket' ? 'id' : ['update_schedule', 'delete_schedule', 'generate_content', 'record_metrics'].includes(toolName) ? 'id' : 'scheduleId';
  const id = args[idKey];
  return map[toolName] && id ? [{ type: map[toolName], id: String(id) }] : undefined;
}

/** 用户取消确认（写操作尚未提交） */
export function cancelAgentWrite(confirmationId: string): void {
  const store = useOpsAgentStore.getState();
  const c = store.getConfirmation(confirmationId);
  if (!c || c.status !== 'pending') return;
  store.setConfirmationStatus(confirmationId, 'cancelled');
  store.addAudit({
    requestId: uid('req'),
    operationId: c.operationId,
    tool: c.toolName,
    argsDigest: JSON.stringify(c.args).slice(0, 300),
    startedAt: Date.now(),
    endedAt: Date.now(),
    ok: false,
    errorCode: 'USER_CANCELLED',
  });
  store.appendMessage({ role: 'note', text: '已取消，未执行任何写入。' });
  finishTurn('cancelled');
}

/* ------------------------------ 停止（FR-A6.6 四态） ------------------------------ */

/**
 * 用户点击「停止」。按提交进度如实回执，已提交的写入不得伪装为取消。
 */
export async function stopAgentTurn(): Promise<void> {
  const store = useOpsAgentStore.getState();
  const phase = store.phase;
  const sid = store.activeSignalId;

  if (phase === 'awaiting-confirm') {
    // 尚未提交：取消待确认即可
    if (store.pendingConfirmationId) {
      cancelAgentWrite(store.pendingConfirmationId);
    }
    return;
  }
  if (phase === 'executing') {
    // 已提交待回执：标记取消请求，但必须等执行结果如实回执，不伪造取消
    store.setPhase('cancel-requested');
    store.appendMessage({ role: 'note', text: '已请求停止：本次写入已提交，正在等待最终回执，结果出来后会如实报告。' });
    return;
  }
  if (sid) {
    // LLM 思考/查询中：中止请求，本轮无任何写入
    await abortChat(sid).catch(() => {});
    store.setActiveSignalId(null);
    store.appendMessage({ role: 'note', text: '已停止（未提交任何写入）。' });
    finishTurn('cancelled');
    return;
  }
  store.setPhase('idle');
}

/* ------------------------------ 辅助入口 ------------------------------ */

/** 错误重试：重发最近一条用户消息 */
export async function retryLastAgentTurn(): Promise<boolean> {
  const last = useOpsAgentStore.getState().lastUserText;
  if (!last) return false;
  return runAgentTurn(last);
}

/** 反向引用（FR-D2）：从工具视图把排期上下文带入对话 */
export async function askAboutSchedule(item: { id: string; title: string; date: string; platform: string }): Promise<boolean> {
  return runAgentTurn(`帮我看看这条排期的情况：${item.date} ${item.platform}《${item.title}》（ID: ${item.id}），包括内容就绪状态、关联工单和效果数据。`);
}

export const OPS_AGENT_PROTOCOL_DOC = `输出严格 JSON：{"reply":"给用户看的话","tool":{"name":"工具名","args":{}}}`;
