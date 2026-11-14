/**
 * 敏感配置项 key —— 主进程加密存储与渲染层查询状态共用。
 *
 * 与 contract.ts 分开的原因：contract.ts 只允许放类型（编译后为空模块），
 * 而这里是需要被主进程与渲染层同时 import 的运行时常量。
 */

export const SECURE_KEY = {
  /** 大模型 API Key */
  aiApiKey: 'ai.apiKey',
} as const;

export type SecureKey = (typeof SECURE_KEY)[keyof typeof SECURE_KEY];
