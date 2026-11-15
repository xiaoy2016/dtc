/**
 * 运营 Agent 会话 store（v0.3 M3 · T4 会话基建；T-AC-008 多会话）
 *
 * 承载：消息流、11 态执行状态（FR-A7.3）、写操作确认记录（FR-A6.3）、
 * 幂等执行缓存（FR-A6.4）、执行审计（FR-A6.5）、会话持久化与恢复（§5.5）、
 * 多会话（新建/切换，仅保留有内容会话，最多 10 个）。
 *
 * 安全约束：确认卡有效性、幂等性在此层由应用代码保证，不依赖模型自我约束。
 *
 * 多会话模型（T-AC-008）：conversations 为会话列表；顶层
 * messages/confirmations/pendingConfirmationId/lastUserText 恒为 active 会话投影，
 * 现有 action（appendMessage/createConfirmation/…）全部作用于 active 会话；
 * phase/activeSignalId/idempotency/audit 为全局状态，不随会话切换。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';

/* ------------------------------ 类型 ------------------------------ */

/** 执行状态机（FR-A7.3 十一态） */
export type AgentPhase =
  | 'idle'
  | 'understanding'
  | 'planning'
  | 'querying'
  | 'awaiting-confirm'
  | 'executing'
  | 'partial'
  | 'succeeded'
  | 'failed'
  | 'cancel-requested'
  | 'cancelled';

export const TERMINAL_PHASES: AgentPhase[] = ['idle', 'succeeded', 'failed', 'cancelled', 'partial'];

/** 进行中（输入框显示「停止」）的相位 */
export const ACTIVE_PHASES: AgentPhase[] = [
  'understanding',
  'planning',
  'querying',
  'executing',
  'cancel-requested',
];

/** 结构化卡片（FR-A1 六类 + 回执/错误） */
export type AgentCard =
  | { kind: 'data'; title: string; rows: { label: string; value: string; delta?: string }[] }
  | {
      kind: 'schedules';
      title: string;
      items: { id: string; date: string; platform: string; title: string; status: string; time?: string }[];
    }
  | { kind: 'confirm'; confirmationId: string }
  | { kind: 'content'; title: string; contentType: 'article' | 'video'; text: string; scheduleId: string }
  | { kind: 'plan'; theme: string; description: string; topics: { platform: string; title: string; time?: string }[] }
  | { kind: 'jump'; label: string; view: 'calendar' | 'tickets' | 'review'; focusScheduleId?: string }
  | { kind: 'receipt'; text: string; view?: 'calendar' | 'tickets' | 'review'; focusScheduleId?: string }
  | { kind: 'error'; message: string; canRetry: boolean };

export type AgentMessageRole = 'user' | 'agent' | 'tool' | 'note';

export interface AgentMessage {
  id: string;
  role: AgentMessageRole;
  /** 用户消息原文 / Agent 回复文本 / 工具结果 JSON / 系统注记 */
  text: string;
  at: number;
  card?: AgentCard;
  /** 模型原始输出（JSON 协议），重建 LLM 上下文用，不直接展示 */
  raw?: string;
}

/** 确认记录（FR-A6.3） */
export interface AgentConfirmation {
  confirmationId: string;
  /** 一次性操作 ID（FR-A6.4 幂等键） */
  operationId: string;
  toolName: string;
  /** 规范化后的参数（schema 校验通过） */
  args: Record<string, unknown>;
  entityId?: string;
  /** 实体版本指纹；确认执行前重新校验，不一致则失效 */
  entityVersion?: string;
  impact: string;
  preview: string;
  danger: boolean;
  createdAt: number;
  status: 'pending' | 'executed' | 'cancelled' | 'expired';
}

/** 执行审计（FR-A6.5）：任一写操作可按 operationId 查完整执行链 */
export interface AgentAuditEntry {
  requestId: string;
  sessionId: string;
  operationId: string;
  tool: string;
  /** 参数摘要（截断，不含敏感值） */
  argsDigest: string;
  confirmedAt?: number;
  startedAt: number;
  endedAt?: number;
  ok?: boolean;
  errorCode?: string;
  entities?: { type: string; id: string }[];
}

/** 幂等缓存：operationId → 首次执行结果摘要（FR-A6.4） */
interface IdempotencyRecord {
  operationId: string;
  toolName: string;
  summary: string;
  ok: boolean;
  at: number;
}

/** 多会话单条会话（T-AC-008） */
export interface AgentConversationSession {
  sessionId: string;
  /** 会话标题：首条用户消息前 20 字，无消息为「新会话」 */
  title: string;
  messages: AgentMessage[];
  confirmations: Record<string, AgentConfirmation>;
  pendingConfirmationId: string | null;
  lastUserText: string | null;
  updatedAt: number;
}

/** 旧版单会话持久化结构（升级迁移兼容用） */
interface PersistedSession {
  sessionId: string;
  messages: AgentMessage[];
  confirmations: Record<string, AgentConfirmation>;
}

/** 多会话持久化结构（T-AC-008） */
interface PersistedConversations {
  conversations: AgentConversationSession[];
  activeSessionId: string;
}

interface OpsAgentState {
  /** 当前 active 会话 id（与 activeSessionId 同步，保留旧字段名兼容调用方） */
  sessionId: string;
  activeSessionId: string;
  /** active 会话标题 */
  title: string;
  /** 有内容的会话列表（按 updatedAt 降序，最多 10 个） */
  conversations: AgentConversationSession[];
  /** active 会话投影 */
  messages: AgentMessage[];
  phase: AgentPhase;
  /** 本轮 abort 的 signalId（停止按钮用） */
  activeSignalId: string | null;
  /** 当前待确认（同一时刻最多一张） */
  pendingConfirmationId: string | null;
  /** active 会话投影 */
  confirmations: Record<string, AgentConfirmation>;
  idempotency: Record<string, IdempotencyRecord>;
  audit: AgentAuditEntry[];
  /** 最近一次用户消息（错误重试用） */
  lastUserText: string | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  persist: () => void;
  /** 旧「清空开新」入口：保留导出兼容调用方，内部委托 newConversation */
  resetSession: () => void;
  /** 新建会话：仅当 phase 为终止态允许；active 会话有消息时已天然在列表 */
  newConversation: () => boolean;
  /** 切换会话：ACTIVE_PHASES 期间禁止；恢复该会话消息/确认卡/待确认/最近输入 */
  switchConversation: (id: string) => void;

  appendMessage: (msg: Omit<AgentMessage, 'id' | 'at'>) => AgentMessage;
  setPhase: (phase: AgentPhase) => void;
  setActiveSignalId: (id: string | null) => void;
  setLastUserText: (text: string | null) => void;

  createConfirmation: (c: Omit<AgentConfirmation, 'confirmationId' | 'createdAt' | 'status'>) => AgentConfirmation;
  getConfirmation: (id: string) => AgentConfirmation | undefined;
  setConfirmationStatus: (id: string, status: AgentConfirmation['status']) => void;
  expireStaleConfirmations: () => void;

  /** 幂等查询：重复提交返回首次结果 */
  getIdempotentResult: (operationId: string) => IdempotencyRecord | undefined;
  recordIdempotentResult: (rec: Omit<IdempotencyRecord, 'at'>) => void;

  addAudit: (entry: Omit<AgentAuditEntry, 'sessionId'>) => AgentAuditEntry;
}

/* ------------------------------ 常量 ------------------------------ */

const SESSION_KEY = 'dtc-dms:agentSession';
const CONVERSATIONS_KEY = 'dtc-dms:agentConversations';
const AUDIT_KEY = 'dtc-dms:agentAudit';
/** 确认卡有效期（毫秒）：超时自动失效，要求重新预览 */
export const CONFIRM_TTL_MS = 5 * 60 * 1000;
/** 持久化消息上限（每会话） */
const PERSIST_MESSAGES = 80;
/** 审计留存上限 */
const AUDIT_LIMIT = 200;
/** 轮次裁剪阈值（§5.5：超过 20 轮早期轮次摘要化） */
const TRIM_ROUNDS = 20;
/** 会话列表上限（超出按 updatedAt 淘汰最旧，T-AC-008） */
const MAX_CONVERSATIONS = 10;

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function summarizeMessages(messages: AgentMessage[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === 'user' && m.text) lines.push(`用户：${m.text.slice(0, 80)}`);
    else if (m.role === 'agent' && m.text) lines.push(`助手：${m.text.slice(0, 80)}`);
  }
  return lines.join('\n');
}

/** 会话标题：首条用户消息前 20 字；无消息时「新会话」 */
function deriveTitle(messages: AgentMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text);
  return firstUser ? firstUser.text.slice(0, 20) : '新会话';
}

/** active 会话 upsert 进列表：仅收录有内容的会话，超限按 updatedAt 淘汰最旧 */
function upsertConversations(s: {
  activeSessionId: string;
  title?: string;
  messages: AgentMessage[];
  confirmations: Record<string, AgentConfirmation>;
  pendingConfirmationId: string | null;
  lastUserText: string | null;
  conversations: AgentConversationSession[];
}): AgentConversationSession[] {
  const rest = s.conversations.filter((c) => c.sessionId !== s.activeSessionId);
  const hasContent = s.messages.length > 0 || Object.keys(s.confirmations).length > 0;
  if (!hasContent) return rest;
  const record: AgentConversationSession = {
    sessionId: s.activeSessionId,
    title: s.title || deriveTitle(s.messages),
    messages: s.messages,
    confirmations: s.confirmations,
    pendingConfirmationId: s.pendingConfirmationId,
    lastUserText: s.lastUserText,
    updatedAt: Date.now(),
  };
  return [record, ...rest].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

/** 恢复会话规范化：重启后 pending 确认一律 expired（跨进程无法保证实体新鲜度） */
function normalizeConversation(c: AgentConversationSession): AgentConversationSession {
  const pending = Object.values(c.confirmations ?? {}).find((x) => x.status === 'pending');
  const confirmations = pending
    ? {
        ...(c.confirmations ?? {}),
        [pending.confirmationId]: { ...pending, status: 'expired' as const },
      }
    : (c.confirmations ?? {});
  return {
    ...c,
    title: c.title || deriveTitle(c.messages),
    confirmations,
    pendingConfirmationId: null,
  };
}

/* ------------------------------ Store ------------------------------ */

const initialSessionId = uid('sess');

export const useOpsAgentStore = create<OpsAgentState>()((set, get) => ({
  sessionId: initialSessionId,
  activeSessionId: initialSessionId,
  title: '新会话',
  conversations: [],
  messages: [],
  phase: 'idle',
  activeSignalId: null,
  pendingConfirmationId: null,
  confirmations: {},
  idempotency: {},
  audit: [],
  lastUserText: null,
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) return;
    try {
      // 优先读多会话新 key（T-AC-008）
      const saved = await bridge.store.get<PersistedConversations>(CONVERSATIONS_KEY);
      if (saved && Array.isArray(saved.conversations) && saved.conversations.length > 0) {
        const conversations = saved.conversations.map(normalizeConversation);
        const activeId = conversations.some((c) => c.sessionId === saved.activeSessionId)
          ? saved.activeSessionId
          : conversations[0].sessionId;
        const active = conversations.find((c) => c.sessionId === activeId)!;
        set({
          conversations,
          activeSessionId: activeId,
          sessionId: activeId,
          title: active.title,
          messages: active.messages,
          confirmations: active.confirmations,
          // 重启后待确认一律作废
          pendingConfirmationId: null,
          lastUserText: active.lastUserText,
          hydrated: true,
        });
        return;
      }
      // 降级：旧单会话 key 迁移为 conversations[0]（兼容升级）
      const legacy = await bridge.store.get<PersistedSession>(SESSION_KEY);
      if (legacy?.sessionId && Array.isArray(legacy.messages)) {
        const migrated = normalizeConversation({
          sessionId: legacy.sessionId,
          title: '',
          messages: legacy.messages,
          confirmations: legacy.confirmations ?? {},
          pendingConfirmationId: null,
          lastUserText: null,
          updatedAt: Date.now(),
        });
        set({
          conversations: migrated.messages.length > 0 ? [migrated] : [],
          activeSessionId: migrated.sessionId,
          sessionId: migrated.sessionId,
          title: migrated.title,
          messages: migrated.messages,
          confirmations: migrated.confirmations,
          pendingConfirmationId: null,
          lastUserText: null,
          hydrated: true,
        });
        get().persist(); // 尽快落新 key，后续启动走新格式
        return;
      }
    } catch (e) {
      console.error('[ops-agent] hydrate failed:', e);
    }
    set({ hydrated: true });
  },

  persist: () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      const { conversations, activeSessionId, audit, idempotency } = get();
      const payload: PersistedConversations = {
        activeSessionId,
        conversations: conversations.map((c) => ({ ...c, messages: c.messages.slice(-PERSIST_MESSAGES) })),
      };
      void bridge.store.set(CONVERSATIONS_KEY, payload).catch(() => {});
      void bridge.store
        .set(AUDIT_KEY, { audit: audit.slice(-AUDIT_LIMIT), idempotency: Object.fromEntries(
          Object.entries(idempotency).slice(-AUDIT_LIMIT)
        ) })
        .catch(() => {});
    }, 300);
  },

  resetSession: () => {
    get().newConversation();
  },

  newConversation: () => {
    const s = get();
    if (!TERMINAL_PHASES.includes(s.phase)) return false; // 仅终止态允许（UI 侧同时禁用入口）
    const id = uid('sess');
    set({
      sessionId: id,
      activeSessionId: id,
      title: '新会话',
      messages: [],
      phase: 'idle',
      activeSignalId: null,
      pendingConfirmationId: null,
      confirmations: {},
      lastUserText: null,
    });
    get().persist();
    return true;
  },

  switchConversation: (id) => {
    const s = get();
    if (ACTIVE_PHASES.includes(s.phase)) return; // 执行中禁止切换
    if (id === s.activeSessionId) return;
    const target = s.conversations.find((c) => c.sessionId === id);
    if (!target) return;
    set({
      sessionId: target.sessionId,
      activeSessionId: target.sessionId,
      title: target.title,
      messages: target.messages,
      confirmations: target.confirmations,
      pendingConfirmationId: target.pendingConfirmationId,
      lastUserText: target.lastUserText,
    });
    get().persist();
  },

  appendMessage: (msg) => {
    const full: AgentMessage = { ...msg, id: uid('msg'), at: Date.now() };
    set((s) => {
      let messages = [...s.messages, full];
      // 长会话裁剪：超过阈值把早期轮次收敛为一条摘要（保留实体 ID/约束/待办信息的最小化实现）
      const rounds = messages.filter((m) => m.role === 'user').length;
      if (rounds > TRIM_ROUNDS) {
        const keep = messages.slice(-TRIM_ROUNDS * 2);
        const dropped = messages.slice(0, messages.length - keep.length);
        messages = [
          {
            id: 'summary',
            role: 'note',
            text: `（早期对话摘要）\n${summarizeMessages(dropped)}`,
            at: dropped[0]?.at ?? Date.now(),
          },
          ...keep,
        ];
      }
      // 首条用户消息 → 会话标题（前 20 字）
      const title =
        !s.messages.some((m) => m.role === 'user') && msg.role === 'user' && msg.text
          ? msg.text.slice(0, 20) || '新会话'
          : s.title || deriveTitle(messages);
      const next = { ...s, messages, title };
      return { messages, title, conversations: upsertConversations(next) };
    });
    get().persist();
    return full;
  },

  setPhase: (phase) => set({ phase }),
  setActiveSignalId: (id) => set({ activeSignalId: id }),
  setLastUserText: (text) => set({ lastUserText: text }),

  createConfirmation: (c) => {
    const record: AgentConfirmation = {
      ...c,
      confirmationId: uid('conf'),
      createdAt: Date.now(),
      status: 'pending',
    };
    set((s) => {
      const confirmations = { ...s.confirmations, [record.confirmationId]: record };
      const pendingConfirmationId = record.confirmationId;
      const next = { ...s, confirmations, pendingConfirmationId };
      return {
        confirmations,
        pendingConfirmationId,
        conversations: upsertConversations(next),
      };
    });
    get().persist();
    return record;
  },

  getConfirmation: (id) => get().confirmations[id],

  setConfirmationStatus: (id, status) => {
    set((s) => {
      const c = s.confirmations[id];
      if (!c) return {};
      const confirmations = { ...s.confirmations, [id]: { ...c, status } };
      const pendingConfirmationId = s.pendingConfirmationId === id ? null : s.pendingConfirmationId;
      const next = { ...s, confirmations, pendingConfirmationId };
      return {
        confirmations,
        pendingConfirmationId,
        conversations: upsertConversations(next),
      };
    });
    get().persist();
  },

  expireStaleConfirmations: () => {
    const now = Date.now();
    const { confirmations, pendingConfirmationId } = get();
    const pending = pendingConfirmationId ? confirmations[pendingConfirmationId] : undefined;
    if (pending && pending.status === 'pending' && now - pending.createdAt > CONFIRM_TTL_MS) {
      get().setConfirmationStatus(pending.confirmationId, 'expired');
    }
  },

  getIdempotentResult: (operationId) => get().idempotency[operationId],

  recordIdempotentResult: (rec) => {
    set((s) => ({ idempotency: { ...s.idempotency, [rec.operationId]: { ...rec, at: Date.now() } } }));
    get().persist();
  },

  addAudit: (entry) => {
    const full: AgentAuditEntry = { ...entry, sessionId: get().activeSessionId };
    set((s) => ({ audit: [...s.audit, full].slice(-AUDIT_LIMIT) }));
    get().persist();
    return full;
  },
}));

/** 当前面相是否允许发起新一轮对话（执行中禁止并发发问，§5.5） */
export function canAcceptInput(phase: AgentPhase): boolean {
  return !ACTIVE_PHASES.includes(phase);
}
