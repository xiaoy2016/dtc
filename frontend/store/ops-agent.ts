/**
 * 运营 Agent 会话 store（v0.3 M3 · T4 会话基建）
 *
 * 承载：消息流、11 态执行状态（FR-A7.3）、写操作确认记录（FR-A6.3）、
 * 幂等执行缓存（FR-A6.4）、执行审计（FR-A6.5）、会话持久化与恢复（§5.5）。
 *
 * 安全约束：确认卡有效性、幂等性在此层由应用代码保证，不依赖模型自我约束。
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

interface PersistedSession {
  sessionId: string;
  messages: AgentMessage[];
  confirmations: Record<string, AgentConfirmation>;
}

interface OpsAgentState {
  sessionId: string;
  messages: AgentMessage[];
  phase: AgentPhase;
  /** 本轮 abort 的 signalId（停止按钮用） */
  activeSignalId: string | null;
  /** 当前待确认（同一时刻最多一张） */
  pendingConfirmationId: string | null;
  confirmations: Record<string, AgentConfirmation>;
  idempotency: Record<string, IdempotencyRecord>;
  audit: AgentAuditEntry[];
  /** 最近一次用户消息（错误重试用） */
  lastUserText: string | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  persist: () => void;
  resetSession: () => void;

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
const AUDIT_KEY = 'dtc-dms:agentAudit';
/** 确认卡有效期（毫秒）：超时自动失效，要求重新预览 */
export const CONFIRM_TTL_MS = 5 * 60 * 1000;
/** 持久化消息上限 */
const PERSIST_MESSAGES = 80;
/** 审计留存上限 */
const AUDIT_LIMIT = 200;
/** 轮次裁剪阈值（§5.5：超过 20 轮早期轮次摘要化） */
const TRIM_ROUNDS = 20;

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function summarizeMessages(messages: AgentMessage[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === 'user' && m.text) lines.push(`用户：${m.text.slice(0, 80)}`);
    else if (m.role === 'agent' && m.text) lines.push(`助手：${m.text.slice(0, 80)}`);
  }
  return lines.join('\n');
}

/* ------------------------------ Store ------------------------------ */

export const useOpsAgentStore = create<OpsAgentState>()((set, get) => ({
  sessionId: uid('sess'),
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
      const saved = await bridge.store.get<PersistedSession>(SESSION_KEY);
      if (saved?.sessionId && Array.isArray(saved.messages)) {
        const pending = Object.values(saved.confirmations ?? {}).find((c) => c.status === 'pending');
        set({
          sessionId: saved.sessionId,
          messages: saved.messages,
          confirmations: saved.confirmations ?? {},
          // 重启后待确认一律作废（跨进程无法保证实体新鲜度）
          pendingConfirmationId: null,
          ...(pending
            ? {
                confirmations: {
                  ...saved.confirmations,
                  [pending.confirmationId]: { ...pending, status: 'expired' as const },
                },
              }
            : {}),
          hydrated: true,
        });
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
      const { sessionId, messages, confirmations, audit, idempotency } = get();
      const payload: PersistedSession = {
        sessionId,
        messages: messages.slice(-PERSIST_MESSAGES),
        confirmations,
      };
      void bridge.store.set(SESSION_KEY, payload).catch(() => {});
      void bridge.store
        .set(AUDIT_KEY, { audit: audit.slice(-AUDIT_LIMIT), idempotency: Object.fromEntries(
          Object.entries(idempotency).slice(-AUDIT_LIMIT)
        ) })
        .catch(() => {});
    }, 300);
  },

  resetSession: () => {
    set({
      sessionId: uid('sess'),
      messages: [],
      phase: 'idle',
      activeSignalId: null,
      pendingConfirmationId: null,
      confirmations: {},
      lastUserText: null,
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
      return { messages };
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
    set((s) => ({
      confirmations: { ...s.confirmations, [record.confirmationId]: record },
      pendingConfirmationId: record.confirmationId,
    }));
    get().persist();
    return record;
  },

  getConfirmation: (id) => get().confirmations[id],

  setConfirmationStatus: (id, status) => {
    set((s) => {
      const c = s.confirmations[id];
      if (!c) return {};
      return {
        confirmations: { ...s.confirmations, [id]: { ...c, status } },
        pendingConfirmationId: s.pendingConfirmationId === id ? null : s.pendingConfirmationId,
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
    const full: AgentAuditEntry = { ...entry, sessionId: get().sessionId };
    set((s) => ({ audit: [...s.audit, full].slice(-AUDIT_LIMIT) }));
    get().persist();
    return full;
  },
}));

/** 当前面相是否允许发起新一轮对话（执行中禁止并发发问，§5.5） */
export function canAcceptInput(phase: AgentPhase): boolean {
  return !ACTIVE_PHASES.includes(phase);
}
