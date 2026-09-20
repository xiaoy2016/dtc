/**
 * 渠道注册表（CDP 自动化版）
 *
 * 每个渠道一个文件夹，里导出：
 *   config      —— 渠道元信息 + loginFields（前端表单渲染用）
 *   loginSteps  —— 自动登录步骤生成函数
 *   publishSteps —— 自动发布步骤生成函数
 */

/** CDP 操作步骤类型（从 cdp-engine.ts 迁移） */
export type Step =
  | { kind: 'navigate'; url: string }
  | { kind: 'waitLogin'; urlPattern: string; timeoutMs?: number }
  | { kind: 'waitElement'; selector: string; timeoutMs?: number }
  | { kind: 'uploadFile'; selector: string; filePath: string; field?: 'files' | 'path' }
  | { kind: 'fillText'; selector: string; value: string; clearBefore?: boolean }
  | { kind: 'click'; selector: string }
  | { kind: 'waitUrlChange'; pattern: string; timeoutMs?: number }
  | { kind: 'waitPublishSuccess'; urlPattern?: string; selector?: string; timeoutMs?: number }
  | { kind: 'humanInTheLoop'; reason: string; hint?: string }
  | { kind: 'screenshot'; label?: string };

import * as wechatOa from './wechat-oa';
import * as wechatChannels from './wechat-channels';
import * as tiktok from './tiktok';
import * as kuaishou from './kuaishou';
import * as rednote from './rednote';

export type ChannelModule = {
  config: {
    platform: string;
    label: string;
    loginUrl: string;
    publishUrl: string;
    /** CDP 登录需要用户填写的字段（账号密码 / 手机号） */
    loginFields: { key: string; label: string; placeholder: string; secret?: boolean }[];
  };
  loginSteps: (...args: any[]) => Step[];
  publishSteps: (...args: any[]) => Step[];
};

const modules: Record<string, ChannelModule> = {
  OfficialAccount: wechatOa,
  WeChatChannels: wechatChannels,
  TikTok: tiktok,
  Kuaishou: kuaishou,
  RedNote: rednote,
};

export function listChannels() {
  return Object.values(modules).map((m) => m.config);
}

export function getChannel(platform: string): ChannelModule | undefined {
  return modules[platform];
}

export function getLoginFields(platform: string) {
  return modules[platform]?.config.loginFields ?? [];
}
