import { bridge } from '@/lib/bridge';
import { useSettingsStore } from '@/store/settings';
import type { ChatMessage, LLMResponse } from '../../electron/shared/contract';

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  signalId?: string;
  /** 最大重试次数（指数退避，默认 2 次） */
  retries?: number;
}

/** 判断是否为可重试的网络/临时错误（而非 JSON 解析/参数错误） */
function isRetryableError(err: unknown): boolean {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('timeout') ||
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('econn') ||
      msg.includes('reset') ||
      msg.includes('503') ||
      msg.includes('502') ||
      msg.includes('429') ||
      msg.includes('rate') ||
      msg.includes('overload') ||
      msg.includes('temporarily')
    );
  }
  return false;
}

/** 渲染层统一的大模型入口：带指数退避重试，仅网络/临时错误触发 */
export async function chat(
  messages: ChatMessage[],
  options: ChatOptions = {}
): Promise<LLMResponse> {
  const s = useSettingsStore.getState().settings;
  const maxRetries = options.retries ?? 2;
  let lastErr: unknown = null;

  // Key 未配置时给出明确引导，不发无意义的请求
  if (!s.apiKeyConfigured) {
    throw new Error('未配置 API Key，请前往「设置 - AI 模型服务」填写。');
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await bridge.llm.chat({
        provider: s.provider,
        // apiKey 不再由渲染层传递：明文只存在主进程加密区，由主进程注入
        model: s.model,
        baseUrl: s.baseUrl || undefined,
        messages,
        temperature: options.temperature ?? s.temperature,
        maxTokens: options.maxTokens ?? s.maxTokens,
        signalId: options.signalId,
      });
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries && isRetryableError(err)) {
        // 指数退避：1s, 2s, 4s ...
        const delay = Math.pow(2, attempt) * 1000;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function chatText(
  messages: ChatMessage[],
  options: ChatOptions = {}
): Promise<string> {
  const res = await chat(messages, options);
  return res.text.trim();
}

/** 模型连通性自检 */
export async function testConnection(): Promise<string> {
  const text = await chatText(
    [{ role: 'user', content: '回复两个字：可用' }],
    { maxTokens: 32, temperature: 0.1 }
  );
  return text || '模型无返回内容';
}

export function abortChat(signalId: string) {
  return bridge.llm.abort(signalId);
}
