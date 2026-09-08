import type { ChatMessage, LLMRequest, LLMResponse } from '../shared/contract';

const DEFAULT_BASE_URL: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
};

function extractJsonText(payload: unknown): string {
  // Gemini 原生协议
  const gemini = payload as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const parts = gemini?.candidates?.[0]?.content?.parts;
  if (parts?.length) {
    return parts.map((p) => p.text ?? '').join('');
  }
  // OpenAI 兼容协议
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

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContents?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents: rest.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini 请求失败 ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const usage = (data as { usageMetadata?: LLMResponse['usage'] }).usageMetadata;
    return { text: extractJsonText(data), usage };
  }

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
