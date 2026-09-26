/**
 * mock LLM（T-00-017）：b2b.ts 经 `import { chat } from '../services/llm'` 调用。
 *
 * llm.ts 本身纯净（type-only import），基线单测无需 mock；
 * V3 摘要/提炼集成测试用 vi.mock 逐场景注入本文件的响应脚本：
 *   - ok:        正常 JSON（三段式摘要 / leads）
 *   - truncated: 以 '{' 开头但 '}' 缺失（N6 截断复现）
 *   - rate-limit: 抛 HTTP 429
 *   - timeout:   抛超时
 *   - malformed: 非法 JSON 噪声文本
 */
export type LlmScenario = 'ok' | 'truncated' | 'rate-limit' | 'timeout' | 'malformed';

export function llmResponse(scenario: LlmScenario, body: unknown): string {
  switch (scenario) {
    case 'ok':
      return JSON.stringify(body);
    case 'truncated':
      return JSON.stringify(body).slice(0, Math.floor(JSON.stringify(body).length / 2));
    case 'rate-limit':
      throw Object.assign(new Error('429 Too Many Requests'), { statusCode: 429 });
    case 'timeout':
      throw new Error('request timeout after 30000ms');
    case 'malformed':
      return '好的，以下是分析结果：……（非 JSON 文本）';
  }
}
