import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Send,
  BarChart3,
  ListChecks,
  MessageCircle,
  MessageSquarePlus,
  Square,
  RotateCcw,
  Settings,
  AlertTriangle,
  Users,
} from 'lucide-react';
import { useSettingsStore } from '@/store/settings';
import { useAccountsStore } from '@/store/accounts';
import { bridge } from '@/lib/bridge';
import {
  useOpsAgentStore,
  canAcceptInput,
  type AgentCard as Card,
  type AgentMessage,
  type AgentConfirmation,
} from '@/store/ops-agent';
import {
  runAgentTurn,
  confirmAgentWrite,
  cancelAgentWrite,
  stopAgentTurn,
  retryLastAgentTurn,
} from '@/services/ops-agent';

interface Props {
  onNavigateSettings?: () => void;
}

const PHASE_LABEL: Record<string, string> = {
  understanding: '正在理解需求…',
  planning: '正在规划步骤…',
  querying: '正在查询数据…',
  awaiting_confirm: '等待确认…',
  executing: '正在执行…',
  'cancel-requested': '正在停止…',
};

/** 会话相对时间（下拉列表展示用） */
function relativeTime(at: number): string {
  const diff = Date.now() - at;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

/* ------------------------------ 卡片子组件 ------------------------------ */

/** 确认卡（FR-A6.3）：删除类双重谨慎 —— 先点「删除」再点红色确认 */
function ConfirmCard({
  confirmation,
  onConfirm,
  onCancel,
}: {
  confirmation: AgentConfirmation;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const done = confirmation.status !== 'pending';
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 mt-1.5 ${
        done
          ? 'border-slate-200 bg-slate-50 opacity-60'
          : confirmation.danger
            ? 'border-rose-300 bg-rose-50/60'
            : 'border-amber-300 bg-amber-50/50'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {confirmation.danger && <AlertTriangle size={13} className="text-rose-500 shrink-0" />}
        <p className={`text-xs font-bold ${confirmation.danger ? 'text-rose-700' : 'text-amber-700'}`}>
          {confirmation.danger ? '不可逆操作 · 请谨慎确认' : '操作确认'}
        </p>
        {done && (
          <span className="text-[9px] font-bold text-slate-400 ml-auto">
            {confirmation.status === 'executed' ? '已执行' : confirmation.status === 'cancelled' ? '已取消' : '已失效'}
          </span>
        )}
      </div>
      <p className="text-[11px] text-slate-700 mt-1.5 leading-relaxed">
        <span className="font-bold">影响范围：</span>
        {confirmation.impact}
      </p>
      {confirmation.preview && (
        <p className="text-[11px] text-slate-500 mt-1 whitespace-pre-wrap leading-relaxed bg-white/70 rounded-lg px-2 py-1.5">
          {confirmation.preview}
        </p>
      )}
      {!done && (
        <div className="flex items-center gap-2 mt-2">
          {confirmation.danger && !armed ? (
            <button
              onClick={() => setArmed(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors"
            >
              删除
            </button>
          ) : (
            <button
              onClick={() => {
                setArmed(false);
                onConfirm();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold text-white transition-colors ${
                confirmation.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {confirmation.danger ? '确认删除（不可撤销）' : '确认执行'}
            </button>
          )}
          <button
            onClick={() => {
              setArmed(false);
              onCancel();
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-500 hover:text-slate-700 transition-colors"
          >
            取消
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ 消息渲染 ------------------------------ */

function MessageBlock({
  msg,
  confirmation,
}: {
  msg: AgentMessage;
  confirmation?: AgentConfirmation;
}) {
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] bg-blue-600 text-white text-xs font-medium rounded-2xl rounded-br-md px-3 py-2 leading-relaxed whitespace-pre-wrap break-words">
          {msg.text}
        </div>
      </div>
    );
  }
  if (msg.role === 'tool') {
    return (
      <p className="text-[10px] text-slate-300 text-center truncate px-2" title={msg.text}>
        ⚙ 工具调用完成
      </p>
    );
  }
  if (msg.role === 'note') {
    return (
      <p className="text-[10px] text-slate-400 text-center px-2 leading-relaxed whitespace-pre-wrap">
        {msg.text}
      </p>
    );
  }
  // agent
  const card = msg.card;
  return (
    <div className="flex justify-start">
      <div className="max-w-[92%] space-y-1">
        {msg.text && (
          <div className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words bg-white border border-slate-100 rounded-2xl rounded-bl-md px-3 py-2 shadow-sm">
            {msg.text}
          </div>
        )}
        {card?.kind === 'confirm' && confirmation && (
          <ConfirmCard
            confirmation={confirmation}
            onConfirm={() => void confirmAgentWrite(confirmation.confirmationId)}
            onCancel={() => cancelAgentWrite(confirmation.confirmationId)}
          />
        )}
        {card?.kind === 'error' && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-3 py-2 mt-1.5">
            <p className="text-[11px] text-rose-600 leading-relaxed break-words">⚠ {card.message}</p>
            {card.canRetry && (
              <button
                onClick={() => void retryLastAgentTurn()}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-800"
              >
                <RotateCcw size={11} />
                重试
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ 主组件 ------------------------------ */

/** 平台中文名（失效提醒可读性，T-AC-010） */
const LOGIN_EXPIRED_PLATFORM_LABEL: Record<string, string> = {
  TikTok: '抖音',
  WeChatChannels: '微信视频号',
  OfficialAccount: '微信公众号',
  RedNote: '小红书',
  Kuaishou: '快手',
};

export default function AgentConversation({ onNavigateSettings }: Props) {
  const aiConfigured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  const messages = useOpsAgentStore((s) => s.messages);
  const phase = useOpsAgentStore((s) => s.phase);
  const confirmations = useOpsAgentStore((s) => s.confirmations);
  const hydrate = useOpsAgentStore((s) => s.hydrate);
  // 多会话（T-AC-008）
  const conversations = useOpsAgentStore((s) => s.conversations);
  const activeSessionId = useOpsAgentStore((s) => s.activeSessionId);
  const activeTitle = useOpsAgentStore((s) => s.title);
  const newConversation = useOpsAgentStore((s) => s.newConversation);
  const switchConversation = useOpsAgentStore((s) => s.switchConversation);

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // 失效主动提醒（T-AC-010）：主进程启动探测到新增 expired → Agent 对话逐号注入重登引导。
  // 执行中的轮次不打断（账号页徽标已随 load 刷新，下轮对话模型可经 get_accounts 感知）。
  useEffect(() => {
    const off = bridge.on('accounts:loginExpired', (raw: unknown) => {
      const expired = (Array.isArray(raw) ? raw : []) as Array<{
        id: string;
        name: string;
        platform: string;
      }>;
      if (expired.length === 0) return;
      void useAccountsStore.getState().load();
      const s = useOpsAgentStore.getState();
      if (!canAcceptInput(s.phase)) return;
      const names = expired
        .map((a) => `「${a.name}」（${LOGIN_EXPIRED_PLATFORM_LABEL[a.platform] ?? a.platform}）`)
        .join('、');
      s.appendMessage({
        role: 'agent',
        text: `检测到采集账号登录态失效：${names}。请到「采集账号」页对应账号点「重新登录」完成平台授权，巡航采集才能继续使用${expired.length > 1 ? '这些账号' : '该账号'}。`,
      });
    });
    return off;
  }, []);

  // 新消息自动滚底
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, phase]);

  const busy = !canAcceptInput(phase);
  const canSwitch = canAcceptInput(phase);
  const showWelcome = messages.length === 0;

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setInput('');
    void runAgentTurn(text);
  };

  const quickChips: { label: string; icon: typeof Users; prompt: string }[] = [
    { label: '查一下我的线索', icon: Users, prompt: '帮我查一下现在的线索' },
    { label: '线索概览', icon: BarChart3, prompt: '线索整体情况怎么样？' },
    { label: '评论线索情况', icon: MessageCircle, prompt: '评论线索现在是什么情况？' },
    { label: '今日待跟进', icon: ListChecks, prompt: '今天有哪些待跟进任务？' },
  ];

  return (
    <aside className="w-full flex-1 min-w-0">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm flex h-[calc(100vh-13rem)] min-h-[480px] overflow-hidden">
        {/* 左侧会话栏（T-AC-008 反馈：历史会话放左侧） */}
        <div className="w-40 shrink-0 border-r border-slate-100 bg-slate-50/70 flex flex-col">
          <button
            onClick={() => {
              if (!canSwitch) return;
              newConversation();
            }}
            disabled={!canSwitch}
            title={canSwitch ? '新建会话' : '执行中不可切换'}
            className="mx-2 mt-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-2 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <MessageSquarePlus size={13} />
            新建会话
          </button>
          <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-0.5">
            {conversations.length === 0 ? (
              <p className="px-2 py-1.5 text-[10px] text-slate-400">暂无历史会话</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.sessionId}
                  onClick={() => {
                    if (!canSwitch || c.sessionId === activeSessionId) return;
                    switchConversation(c.sessionId);
                  }}
                  disabled={!canSwitch}
                  title={canSwitch ? c.title : '执行中不可切换'}
                  className={`w-full px-2 py-1.5 rounded-lg text-left transition-colors disabled:cursor-not-allowed ${
                    c.sessionId === activeSessionId ? 'bg-blue-50' : 'hover:bg-white'
                  }`}
                >
                  <span
                    className={`block truncate text-[11px] font-bold ${
                      c.sessionId === activeSessionId ? 'text-blue-700' : 'text-slate-600'
                    }`}
                  >
                    {c.title}
                  </span>
                  <span className="block text-[9px] text-slate-400">{relativeTime(c.updatedAt)}</span>
                </button>
              ))
            )}
          </div>
        </div>

        {/* 右栏：对话区 */}
        <div className="flex-1 min-w-0 flex flex-col">
        {/* 头部 */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100 bg-slate-50/60">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
            <Bot size={16} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-slate-900 leading-tight">获客助手</p>
            <p className="text-[10px] text-slate-400 truncate">
              {busy ? PHASE_LABEL[phase] ?? '处理中…' : showWelcome ? 'AI 获客助理 · 默认落地页' : activeTitle}
            </p>
          </div>
        </div>

        {/* 消息流 / 欢迎态 */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[280px]">
          {showWelcome ? (
            aiConfigured ? (
              <>
                <div className="flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot size={14} className="text-white" />
                  </div>
                  <div className="text-xs text-slate-700 leading-relaxed bg-white border border-slate-100 rounded-2xl rounded-bl-md px-3 py-2 shadow-sm">
                    你好，我是获客助手 👋 线索、评论线索、跟进任务和渠道账号状态都可以问我（写操作会先出确认卡）。
                  </div>
                </div>

                {/* 快捷指令 */}
                <div>
                  <p className="text-[10px] text-slate-400 mb-1.5">试试问我</p>
                  <div className="flex flex-wrap gap-2">
                    {quickChips.map((chip) => (
                      <button
                        key={chip.label}
                        onClick={() => send(chip.prompt)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600 transition-all"
                      >
                        <chip.icon size={12} />
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 px-1 leading-relaxed">
                  深度获客操作（巡航采集、线索复核）请使用顶部导航进入对应工作台。
                </p>
              </>
            ) : (
              /* 未配 Key 引导卡（FR-A5） */
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 px-4 py-3.5 mt-2">
                <div className="flex items-center gap-2">
                  <Settings size={16} className="text-blue-500" />
                  <p className="text-sm font-bold text-blue-800">先配置 AI 模型</p>
                </div>
                <p className="text-[11px] text-blue-700 leading-relaxed mt-1.5">
                  获客助手需要调用 AI 模型来理解你的问题并查询数据。请先到「设置 - AI 模型服务」填写 API Key。
                </p>
                <button
                  onClick={onNavigateSettings}
                  className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                >
                  <Settings size={12} />
                  去设置
                </button>
              </div>
            )
          ) : (
            messages.map((m) => (
              <MessageBlock
                key={m.id}
                msg={m}
                confirmation={m.card?.kind === 'confirm' ? confirmations[m.card.confirmationId] : undefined}
              />
            ))
          )}
        </div>

        {/* 输入区 */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 focus-within:border-blue-300 transition-colors">
            <input
              value={input}
              disabled={!aiConfigured || (busy && phase !== 'executing' && phase !== 'cancel-requested')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(input);
              }}
              placeholder={
                !aiConfigured
                  ? '请先配置 AI 模型…'
                  : busy && phase !== 'executing'
                    ? '助手处理中，可点击停止…'
                    : phase === 'awaiting-confirm'
                      ? '请先在上方确认或取消操作…'
                      : '问问线索、跟进任务，或让我查账号状态…'
              }
              className="flex-1 bg-transparent text-sm outline-none text-slate-700 placeholder:text-slate-400 disabled:cursor-not-allowed min-w-0"
            />
            {busy ? (
              <button
                onClick={() => void stopAgentTurn()}
                title="停止"
                className="p-1.5 rounded-lg bg-rose-500 text-white hover:bg-rose-600 transition-colors shrink-0"
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                onClick={() => send(input)}
                disabled={!input.trim() || !aiConfigured || phase === 'awaiting-confirm'}
                title="发送"
                className="p-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 transition-colors shrink-0"
              >
                <Send size={14} />
              </button>
            )}
          </div>
          {!aiConfigured && (
            <button
              onClick={onNavigateSettings}
              className="mt-2 inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:text-blue-800"
            >
              <MessageCircle size={10} />
              配置 AI 模型后即可对话
            </button>
          )}
        </div>
        </div>
      </div>
    </aside>
  );
}
