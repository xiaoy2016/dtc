import type { ChatMessage, LLMRequest, LLMResponse } from '../shared/contract';

const DEFAULT_BASE_URL: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
};

/** OpenAI 兼容协议响应解析：openai / deepseek / custom 三家协议一致（Gemini 原生协议已移除） */
function extractJsonText(payload: unknown): string {
  const oa = payload as { choices?: { message?: { content?: string } }[] };
  const content = oa?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  return '';
}

function normalizeMessages(messages: ChatMessage[]) {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system');
  return { system, rest };
}

/**
 * 统一的大模型调用入口，跑在主进程：
 * 桌面端没有浏览器同源策略限制，也不会把 API Key 暴露在前端请求里。
 */
export async function chat(
  request: LLMRequest,
  signal?: AbortSignal
): Promise<LLMResponse> {
  const {
    provider,
    apiKey,
    model,
    baseUrl,
    messages,
    temperature = 0.8,
    maxTokens,
  } = request;

  if (!apiKey) throw new Error('未配置 API Key，请前往「设置 - 模型服务」填写。');
  if (!model) throw new Error('未配置模型名称。');

  const { system, rest } = normalizeMessages(messages);

  const endpoint =
    baseUrl?.trim() || DEFAULT_BASE_URL[provider] || DEFAULT_BASE_URL.openai;
  const res = await fetch(`${endpoint.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, ...rest].filter(
        (m) => m.content
      ),
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) {
    throw new Error(`模型服务请求失败 ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const usage = (data as { usage?: LLMResponse['usage'] }).usage;
  return { text: extractJsonText(data), usage };
}
